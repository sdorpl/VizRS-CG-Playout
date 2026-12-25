// VizRS Bridge – ogólny dyspozytor komend ErsatzTV legacy.
//
// Wpięcie bez zmiany kodu legacy:
//   DOTNET_STARTUP_HOOKS=/vizrs-bridge/VizRS.Bridge.dll       -> StartupHook.Initialize (rozwiązywanie zestawów)
//   ASPNETCORE_HOSTINGSTARTUPASSEMBLIES=VizRS.Bridge          -> BridgeHostingStartup (oprogramowanie pośrednie)
//
// API (wszystko pod /vizrs-bridge/, nagłówek X-VizRS-Token = VIZRS_BRIDGE_TOKEN):
//   GET  /vizrs-bridge/health            stan mostu i legacy
//   GET  /vizrs-bridge/commands          dozwolone komendy z parametrami
//   POST /vizrs-bridge/command/{Nazwa}   argumenty komendy w JSON -> {"ok":true,"result":…} | {"ok":false,"error":…}
//   GET  /vizrs-bridge/sessions          sesje nadawania legacy (IFFmpegSegmenterService.Workers -> HlsSessionModel)
//   POST /vizrs-bridge/session/{Kanał}/stop  zatrzymanie sesji kanału, jak przycisk Stop w Channels.razor -> {"ok":true,"result":true|false}
//   POST /vizrs-bridge/upload/{Rodzaj}    obraz (Logo|Watermark, treść = bajty pliku) -> SaveArtworkToDisk -> {"ok":true,"result":"<nazwa w pamięci legacy>"}
//   GET  /vizrs-bridge/framerates        klatkaż wyjściowy profili kodowania -> {"ok":true,"result":{"active":…,"problem":…,"rates":{"<IdProfilu>":"25"}}}
//   POST /vizrs-bridge/framerate/{IdProfilu}  {"rate":"25"|"30000/1001"|null} – ustawienie albo powrót do wyliczenia legacy
//   GET  /vizrs-bridge/scans/{Id,Id…}    trwające skany bibliotek (IEntityLocker, IScannerProxyService) i konto Plex (IPlexSecretStore)
//   POST /vizrs-bridge/schedule-check    treść = YAML harmonogramu sekwencyjnego -> {"valid":…,"messages":[…]} (ISequentialScheduleValidator)
//   GET  /vizrs-bridge/watermarks/{Kanał}/{IdPozycji}  znaki wodne, które legacy rysuje w płótnie grafiki pozycji (dla vizrs-ffmpeg)
//   GET  /vizrs-bridge/watermarks/{Kanał}?ids=3,5  wybrane znaki wodne (ID) w kadrze kanału – na przejęcie przez live ingest (dla vizrs-ffmpeg)
//
// Biała lista: plik VIZRS_BRIDGE_COMMANDS (domyślnie commands.txt obok DLL). Komendy spoza listy -> 403.

using System.Collections.Concurrent;
using System.Globalization;
using System.Reflection;
using System.Runtime.Loader;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using MediatR;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;

[assembly: HostingStartup(typeof(VizRS.Bridge.BridgeHostingStartup))]

/// <summary>Hak startowy .NET: pozwala znaleźć VizRS.Bridge po nazwie, choć nie ma go w ErsatzTV.deps.json.</summary>
internal static class StartupHook
{
    public static void Initialize()
    {
        string? dir = Path.GetDirectoryName(typeof(StartupHook).Assembly.Location);
        if (dir is null)
        {
            return;
        }

        AssemblyLoadContext.Default.Resolving += (ctx, name) =>
        {
            if (name.Name is null || !name.Name.StartsWith("VizRS.", StringComparison.Ordinal))
            {
                return null;
            }

            string path = Path.Combine(dir, name.Name + ".dll");
            return File.Exists(path) ? ctx.LoadFromAssemblyPath(path) : null;
        };
    }
}

namespace VizRS.Bridge
{
    public sealed class BridgeHostingStartup : IHostingStartup
    {
        public void Configure(IWebHostBuilder builder) =>
            builder.ConfigureServices(services =>
            {
                services.AddTransient<IStartupFilter, BridgeStartupFilter>();
                FrameRates.Register(services);
            });
    }

    internal sealed class BridgeStartupFilter : IStartupFilter
    {
        public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
        {
            app.UseMiddleware<BridgeMiddleware>();
            next(app);
        };
    }

    /// <summary>Usługi legacy spoza MediatR, szukane po nazwie typu – most nie odwołuje się do zestawów legacy.</summary>
    internal static class Legacy
    {
        public const string Locker = "ErsatzTV.Core.Interfaces.Locking.IEntityLocker";
        public const string Scanner = "ErsatzTV.Core.Interfaces.Metadata.IScannerProxyService";
        public const string PlexSecrets = "ErsatzTV.Core.Interfaces.Plex.IPlexSecretStore";
        public const string ScheduleValidator = "ErsatzTV.Core.Interfaces.Scheduling.ISequentialScheduleValidator";

        public static object? Service(IServiceProvider services, string name)
        {
            Type? type = AppDomain.CurrentDomain.GetAssemblies().Select(a => a.GetType(name, false)).FirstOrDefault(t => t is not null);
            return type is null ? null : services.GetService(type);
        }

        /// <summary>Metoda usługi po nazwie i typach argumentów; brak metody w tej wersji legacy = null.</summary>
        public static object? Call(object service, string method, params object[] args) =>
            service.GetType().GetMethod(method, args.Select(a => a.GetType()).ToArray())?.Invoke(service, args);
    }

    /// <summary>
    /// Blokada biblioteki (kolekcji) przed zleceniem synchronizacji, jak w Libraries.razor legacy: drugie zlecenie
    /// w trakcie jest odrzucane, a ekrany legacy i panelu widzą trwający skan.
    /// </summary>
    internal static class ScanLock
    {
        /// <summary>false = już trwa. `release` cofa blokadę, gdy zlecenie nie trafiło do kolejki (null = nic nie blokowano).</summary>
        public static bool Take(IServiceProvider services, string command, object request, out Action? release)
        {
            release = null;
            string? kind = new[] { "Jellyfin", "Emby", "Plex" }.FirstOrDefault(k => command.Contains(k, StringComparison.Ordinal));
            if (kind is null)
            {
                return true;
            }

            bool library = command == $"ForceSynchronize{kind}LibraryById" || command == $"Synchronize{kind}LibraryByIdIfNeeded";
            if (!library && command != $"Synchronize{kind}Collections")
            {
                return true;
            }

            if (Legacy.Service(services, Legacy.Locker) is not { } locker)
            {
                return true;
            }

            object[] args = library && request.GetType().GetProperty($"{kind}LibraryId")?.GetValue(request) is int id ? [id] : [];
            if (library && args.Length == 0)
            {
                return true;
            }

            string what = library ? "Library" : $"{kind}Collections";
            object? taken = Legacy.Call(locker, "Lock" + what, args);
            if (taken is true)
            {
                release = () => Legacy.Call(locker, "Unlock" + what, args);
            }

            return taken is not false;
        }
    }

    internal sealed class BridgeMiddleware
    {
        private const string Prefix = "/vizrs-bridge";
        private const int MaxBody = 1 << 20;
        private const int MaxUpload = 10 << 20;
        private static readonly string[] UploadKinds = ["Logo", "Watermark"];
        public const string Version = "26.12.13";

        private readonly RequestDelegate _next;
        private readonly byte[]? _token;
        private readonly Registry _registry;

        public BridgeMiddleware(RequestDelegate next)
        {
            _next = next;
            string? token = Environment.GetEnvironmentVariable("VIZRS_BRIDGE_TOKEN");
            _token = string.IsNullOrWhiteSpace(token) || token.Length < 16 ? null : Encoding.UTF8.GetBytes(token);
            _registry = Registry.Load();
            Console.WriteLine(
                _token is null
                    ? "[vizrs-bridge] wyłączony: brak VIZRS_BRIDGE_TOKEN (min. 16 znaków)"
                    : $"[vizrs-bridge] {Version} gotowy: {_registry.Allowed.Count} dozwolonych komend, {_registry.Missing.Count} nieznanych w tej wersji legacy");
        }

        public async Task InvokeAsync(HttpContext ctx)
        {
            PathString path = ctx.Request.Path;
            if (!path.StartsWithSegments(Prefix, StringComparison.Ordinal, out PathString rest))
            {
                await _next(ctx);
                return;
            }

            if (_token is null)
            {
                await Json(ctx, 503, new { ok = false, error = "most wyłączony: ustaw VIZRS_BRIDGE_TOKEN (min. 16 znaków)" });
                return;
            }

            byte[] given = Encoding.UTF8.GetBytes(ctx.Request.Headers["X-VizRS-Token"].ToString());
            if (!CryptographicOperations.FixedTimeEquals(given, _token))
            {
                await Task.Delay(250);
                await Json(ctx, 401, new { ok = false, error = "zły token mostu" });
                return;
            }

            string r = rest.Value ?? string.Empty;
            try
            {
                if (r == "/health" && HttpMethods.IsGet(ctx.Request.Method))
                {
                    await Json(ctx, 200, Health());
                }
                else if (r == "/commands" && HttpMethods.IsGet(ctx.Request.Method))
                {
                    await Json(ctx, 200, new { ok = true, result = _registry.Describe() });
                }
                else if (r.StartsWith("/command/", StringComparison.Ordinal) && HttpMethods.IsPost(ctx.Request.Method))
                {
                    await Command(ctx, r["/command/".Length..]);
                }
                else if (r == "/sessions" && HttpMethods.IsGet(ctx.Request.Method))
                {
                    await Sessions(ctx);
                }
                else if (r.StartsWith("/session/", StringComparison.Ordinal) && r.EndsWith("/stop", StringComparison.Ordinal) && HttpMethods.IsPost(ctx.Request.Method))
                {
                    await StopSession(ctx, r["/session/".Length..^"/stop".Length]);
                }
                else if (r.StartsWith("/upload/", StringComparison.Ordinal) && HttpMethods.IsPost(ctx.Request.Method))
                {
                    await Upload(ctx, r["/upload/".Length..]);
                }
                else if (r == "/framerates" && HttpMethods.IsGet(ctx.Request.Method))
                {
                    await Json(ctx, 200, new { ok = true, result = FrameRates.Describe() });
                }
                else if (r.StartsWith("/framerate/", StringComparison.Ordinal) && HttpMethods.IsPost(ctx.Request.Method))
                {
                    await SetFrameRate(ctx, r["/framerate/".Length..]);
                }
                else if ((r == "/scans" || r.StartsWith("/scans/", StringComparison.Ordinal)) && HttpMethods.IsGet(ctx.Request.Method))
                {
                    await Scans(ctx, r.Length > "/scans/".Length ? r["/scans/".Length..] : string.Empty);
                }
                else if (r == "/schedule-check" && HttpMethods.IsPost(ctx.Request.Method))
                {
                    await ScheduleCheck(ctx);
                }
                else if (r.StartsWith("/watermarks/", StringComparison.Ordinal) && HttpMethods.IsGet(ctx.Request.Method))
                {
                    await ItemWatermarks(ctx, r["/watermarks/".Length..]);
                }
                else
                {
                    await Json(ctx, 404, new { ok = false, error = "nieznany adres mostu" });
                }
            }
            catch (Exception ex)
            {
                Console.WriteLine($"[vizrs-bridge] błąd {r}: {ex}");
                if (!ctx.Response.HasStarted)
                {
                    await Json(ctx, 500, new { ok = false, error = Inner(ex).Message });
                }
            }
        }

        private object Health()
        {
            Assembly? entry = Assembly.GetEntryAssembly();
            string legacy = entry?.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion ?? "?";
            return new
            {
                ok = true,
                result = new
                {
                    bridge = Version,
                    legacy,
                    commandsAllowed = _registry.Allowed.Count,
                    commandsMissing = _registry.Missing,
                    commandsKnown = _registry.KnownCount,
                    frameRate = new { active = FrameRates.Problem is null, problem = FrameRates.Problem },
                },
            };
        }

        private async Task Command(HttpContext ctx, string name)
        {
            if (!_registry.Allowed.TryGetValue(name, out Type? type))
            {
                await Json(ctx, 403, new { ok = false, error = $"komenda '{name}' nie jest dozwolona (biała lista mostu)" });
                return;
            }

            if (ctx.Request.ContentLength is > MaxBody)
            {
                await Json(ctx, 413, new { ok = false, error = "za duże argumenty" });
                return;
            }

            JsonElement args;
            using (var ms = new MemoryStream())
            {
                await ctx.Request.Body.CopyToAsync(ms);
                if (ms.Length > MaxBody)
                {
                    await Json(ctx, 413, new { ok = false, error = "za duże argumenty" });
                    return;
                }

                if (ms.Length == 0)
                {
                    args = JsonDocument.Parse("{}").RootElement;
                }
                else
                {
                    try
                    {
                        args = JsonDocument.Parse(ms.ToArray(), new JsonDocumentOptions { MaxDepth = 32 }).RootElement;
                    }
                    catch (JsonException e)
                    {
                        await Json(ctx, 400, new { ok = false, error = "argumenty to nie JSON: " + e.Message });
                        return;
                    }
                }
            }

            if (args.ValueKind != JsonValueKind.Object)
            {
                await Json(ctx, 400, new { ok = false, error = "argumenty muszą być obiektem JSON" });
                return;
            }

            object request;
            try
            {
                request = Binder.Bind(type, args);
            }
            catch (Exception e)
            {
                await Json(ctx, 400, new { ok = false, error = $"złe argumenty {name}: {Inner(e).Message}" });
                return;
            }

            // Skan biblioteki: legacy zakłada blokadę przed zleceniem, a zdejmuje ją jego ScannerService po skanie.
            if (!ScanLock.Take(ctx.RequestServices, name, request, out Action? release))
            {
                await Json(ctx, 409, new { ok = false, error = "ta synchronizacja już trwa – poczekaj na jej koniec" });
                return;
            }

            // Zadania w tle (np. BuildPlayout) legacy wysyła do kolejki, nie przez MediatR – robimy tak samo.
            bool sent;
            string? queue;
            try
            {
                sent = TryQueue(ctx.RequestServices, request, out queue);
            }
            catch
            {
                release?.Invoke();
                throw;
            }

            if (sent)
            {
                Console.WriteLine($"[vizrs-bridge] {name} -> kolejka {queue}");
                await Json(ctx, 202, new { ok = true, queued = queue });
                return;
            }

            release?.Invoke(); // nie trafiło do kolejki skanera, więc nikt inny blokady nie zdejmie
            var sender = ctx.RequestServices.GetRequiredService<ISender>();
            object? result = await sender.Send(request, ctx.RequestAborted);
            Console.WriteLine($"[vizrs-bridge] {name}");

            // Komenda już się wykonała. Część wyników legacy to leniwe projekcje, których jego UI nie czyta
            // (np. ReplaceProgramScheduleItems) – gdy nie dają się zserializować, zgłaszamy sukces z ostrzeżeniem.
            byte[] body;
            try
            {
                body = JsonSerializer.SerializeToUtf8Bytes(Results.Unwrap(result), Binder.Options);
            }
            catch (Exception e)
            {
                Console.WriteLine($"[vizrs-bridge] {name}: wynik nieczytelny: {Inner(e).Message}");
                body = JsonSerializer.SerializeToUtf8Bytes(
                    new { ok = true, result = (object?)null, warning = "komenda wykonana, ale legacy zwrócił wynik, którego nie da się odczytać: " + Inner(e).Message },
                    Binder.Options);
            }

            await Raw(ctx, 200, body);
        }

        /// <summary>
        /// Wgranie obrazu: SaveArtworkToDisk przyjmuje Stream, więc nie przejdzie przez ogólny dyspozytor JSON.
        /// Tylko obrazy PNG/JPEG/GIF/WebP (typ i sygnatura pliku), do 10 MB, rodzaje Logo i Watermark.
        /// </summary>
        private async Task Upload(HttpContext ctx, string kind)
        {
            if (!_registry.Allowed.TryGetValue("SaveArtworkToDisk", out Type? type))
            {
                await Json(ctx, 403, new { ok = false, error = "komenda 'SaveArtworkToDisk' nie jest dozwolona (biała lista mostu)" });
                return;
            }

            if (!UploadKinds.Contains(kind, StringComparer.Ordinal))
            {
                await Json(ctx, 400, new { ok = false, error = "rodzaj obrazu: Logo albo Watermark" });
                return;
            }

            string ct = (ctx.Request.ContentType ?? string.Empty).Split(';')[0].Trim().ToLowerInvariant();
            if (ctx.Request.ContentLength is > MaxUpload)
            {
                await Json(ctx, 413, new { ok = false, error = "obraz większy niż 10 MB" });
                return;
            }

            using var ms = new MemoryStream();
            byte[] buf = new byte[81920];
            int n;
            while ((n = await ctx.Request.Body.ReadAsync(buf, ctx.RequestAborted)) > 0)
            {
                if (ms.Length + n > MaxUpload)
                {
                    await Json(ctx, 413, new { ok = false, error = "obraz większy niż 10 MB" });
                    return;
                }

                ms.Write(buf, 0, n);
            }

            if (!ImageMatches(ct, ms.GetBuffer().AsSpan(0, (int)ms.Length)))
            {
                await Json(ctx, 415, new { ok = false, error = "dozwolone tylko obrazy PNG, JPEG, GIF i WebP (typ i treść pliku muszą się zgadzać)" });
                return;
            }

            ConstructorInfo ctor = Binder.Constructor(type) ?? throw new InvalidOperationException("SaveArtworkToDisk bez konstruktora");
            ParameterInfo[] ps = ctor.GetParameters();
            if (ps.Length != 3 || ps[0].ParameterType != typeof(Stream) || !ps[1].ParameterType.IsEnum)
            {
                await Json(ctx, 500, new { ok = false, error = "SaveArtworkToDisk ma w tej wersji legacy inne pola" });
                return;
            }

            ms.Position = 0;
            object request = ctor.Invoke([ms, Enum.Parse(ps[1].ParameterType, kind), ct]);
            var sender = ctx.RequestServices.GetRequiredService<ISender>();
            object? result = await sender.Send(request, ctx.RequestAborted);
            Console.WriteLine($"[vizrs-bridge] upload {kind} {ct} {ms.Length} B");
            await Json(ctx, 200, Results.Unwrap(result));
        }

        /// <summary>Klatkaż wyjściowy profilu kodowania: {"rate":"25"} ustawia, {"rate":null} wraca do wyliczenia legacy.</summary>
        private static async Task SetFrameRate(HttpContext ctx, string profile)
        {
            if (!int.TryParse(profile, System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out int id) || id <= 0)
            {
                await Json(ctx, 400, new { ok = false, error = "zły identyfikator profilu kodowania" });
                return;
            }

            if (FrameRates.Problem is { } problem)
            {
                await Json(ctx, 409, new { ok = false, error = "klatkaż profilu nieaktywny w tej wersji legacy: " + problem });
                return;
            }

            string? rate;
            try
            {
                using var ms = new MemoryStream();
                await ctx.Request.Body.CopyToAsync(ms);
                if (ms.Length > 4096)
                {
                    await Json(ctx, 413, new { ok = false, error = "za duże argumenty" });
                    return;
                }

                using JsonDocument doc = JsonDocument.Parse(ms.Length == 0 ? "{}"u8.ToArray() : ms.ToArray());
                JsonElement v = doc.RootElement.ValueKind == JsonValueKind.Object && doc.RootElement.TryGetProperty("rate", out JsonElement x) ? x : default;
                rate = v.ValueKind switch
                {
                    JsonValueKind.String => v.GetString(),
                    JsonValueKind.Null or JsonValueKind.Undefined => null,
                    _ => throw new JsonException("pole rate: tekst albo null"),
                };
            }
            catch (JsonException e)
            {
                await Json(ctx, 400, new { ok = false, error = "argumenty to nie JSON: " + e.Message });
                return;
            }

            if (rate is not null && FrameRates.Invalid(rate) is { } why)
            {
                await Json(ctx, 400, new { ok = false, error = why });
                return;
            }

            FrameRates.Set(id, rate);
            Console.WriteLine($"[vizrs-bridge] profil {id}: klatkaż {rate ?? "jak wylicza legacy"}");
            await Json(ctx, 200, new { ok = true, result = FrameRates.Describe() });
        }

        /// <summary>Trwające skany podanych bibliotek z postępem, synchronizacje kolekcji i stan konta Plex (bez tokenów).</summary>
        private static async Task Scans(HttpContext ctx, string list)
        {
            var ids = new List<int>();
            foreach (string part in list.Split(',', StringSplitOptions.RemoveEmptyEntries))
            {
                if (ids.Count >= 200 || !int.TryParse(part, NumberStyles.None, CultureInfo.InvariantCulture, out int id))
                {
                    await Json(ctx, 400, new { ok = false, error = "zła lista bibliotek (do 200 identyfikatorów po przecinku)" });
                    return;
                }

                ids.Add(id);
            }

            object? locker = Legacy.Service(ctx.RequestServices, Legacy.Locker);
            if (locker is null)
            {
                await Json(ctx, 501, new { ok = false, error = "legacy bez usługi blokad (IEntityLocker)" });
                return;
            }

            object? scanner = Legacy.Service(ctx.RequestServices, Legacy.Scanner);
            var libraries = new Dictionary<string, object>();
            foreach (int id in ids.Distinct())
            {
                bool running = Legacy.Call(locker, "IsLibraryLocked", id) is true;
                // Option<decimal> 0–1; brak = skan jeszcze czeka w kolejce
                object? option = running && scanner is not null ? Legacy.Call(scanner, "GetProgress", id) : null;
                object? progress = option?.GetType().GetProperty("Case")?.GetValue(option);
                libraries[id.ToString(CultureInfo.InvariantCulture)] = new
                {
                    running,
                    percent = progress is decimal d ? (int?)Math.Clamp((int)(d * 100), 0, 100) : null,
                };
            }

            // tylko „jest / nie ma” – tokeny konta nie wychodzą z legacy; null = ta wersja legacy tego nie podaje
            bool? signedIn = null;
            object? secrets = Legacy.Service(ctx.RequestServices, Legacy.PlexSecrets);
            if (secrets is not null && Legacy.Call(secrets, "GetUserAuthTokens") is Task task)
            {
                await task;
                signedIn = task.GetType().GetProperty("Result")?.GetValue(task) is System.Collections.IEnumerable tokens && tokens.Cast<object>().Any();
            }

            await Json(ctx, 200, new
            {
                ok = true,
                result = new
                {
                    libraries,
                    collections = new Dictionary<string, bool>
                    {
                        ["Jellyfin"] = Legacy.Call(locker, "AreJellyfinCollectionsLocked") is true,
                        ["Emby"] = Legacy.Call(locker, "AreEmbyCollectionsLocked") is true,
                        ["Plex"] = Legacy.Call(locker, "ArePlexCollectionsLocked") is true,
                    },
                    plex = new { signedIn },
                },
            });
        }

        /// <summary>Sprawdzenie YAML harmonogramu sekwencyjnego schematem legacy (jak Troubleshooting → Sequential Schedule).</summary>
        private static async Task ScheduleCheck(HttpContext ctx)
        {
            using var ms = new MemoryStream();
            if (ctx.Request.ContentLength is not > MaxBody)
            {
                await ctx.Request.Body.CopyToAsync(ms);
            }

            if (ctx.Request.ContentLength is > MaxBody || ms.Length > MaxBody)
            {
                await Json(ctx, 413, new { ok = false, error = "za duży plik (do 1 MB)" });
                return;
            }

            string yaml = Encoding.UTF8.GetString(ms.ToArray());
            if (string.IsNullOrWhiteSpace(yaml))
            {
                await Json(ctx, 400, new { ok = false, error = "pusty harmonogram" });
                return;
            }

            object? validator = Legacy.Service(ctx.RequestServices, Legacy.ScheduleValidator);
            if (validator is null || Legacy.Call(validator, "ValidateSchedule", yaml, false) is not Task<bool> check)
            {
                await Json(ctx, 501, new { ok = false, error = "legacy bez walidatora harmonogramu (ISequentialScheduleValidator)" });
                return;
            }

            bool valid = await check;
            IList<string> messages = !valid && Legacy.Call(validator, "GetValidationMessages", yaml, false) is Task<IList<string>> why ? await why : [];
            await Json(ctx, 200, new { ok = true, result = new { valid, messages = messages.Take(50) } });
        }

        /// <summary>Usługa sesji nadawania legacy (singleton z DI), szukana po nazwie typu – most nie odwołuje się do zestawów legacy.</summary>
        private static object? Segmenter(HttpContext ctx)
        {
            Type? type = AppDomain.CurrentDomain.GetAssemblies()
                .Select(a => a.GetType("ErsatzTV.Core.Interfaces.FFmpeg.IFFmpegSegmenterService", false))
                .FirstOrDefault(t => t is not null);
            return type is null ? null : ctx.RequestServices.GetService(type);
        }

        /// <summary>Sesje nadawania: to, co legacy pokazuje w Channels (Stop) i w GET /api/sessions.</summary>
        private static async Task Sessions(HttpContext ctx)
        {
            object? service = Segmenter(ctx);
            if (service?.GetType().GetProperty("Workers")?.GetValue(service) is not System.Collections.IEnumerable workers)
            {
                await Json(ctx, 500, new { ok = false, error = "legacy bez usługi sesji (IFFmpegSegmenterService)" });
                return;
            }

            var list = new List<object?>();
            foreach (object w in workers.Cast<object>().ToList())
            {
                list.Add(w.GetType().GetMethod("GetModel", Type.EmptyTypes)?.Invoke(w, null));
            }

            await Json(ctx, 200, new { ok = true, result = list });
        }

        /// <summary>Zatrzymanie sesji kanału (StopChannel); następne żądanie widza uruchomi ją znowu.</summary>
        private static async Task StopSession(HttpContext ctx, string channel)
        {
            if (channel.Length is 0 or > 20 || !channel.All(c => char.IsAsciiLetterOrDigit(c) || c is '.' or '-' or '_'))
            {
                await Json(ctx, 400, new { ok = false, error = "zły numer kanału" });
                return;
            }

            object? service = Segmenter(ctx);
            MethodInfo? stop = service?.GetType().GetMethod("StopChannel", [typeof(string), typeof(CancellationToken)]);
            if (stop?.Invoke(service, [channel, ctx.RequestAborted]) is not Task<bool> task)
            {
                await Json(ctx, 500, new { ok = false, error = "legacy bez StopChannel (IFFmpegSegmenterService)" });
                return;
            }

            bool stopped = await task;
            Console.WriteLine($"[vizrs-bridge] session {channel} stop -> {stopped}");
            await Json(ctx, 200, new { ok = true, result = stopped });
        }

        /// <summary>Znaki wodne pozycji: to, co legacy rysuje w płótnie grafiki (Watermarks.ForItem).</summary>
        private static async Task ItemWatermarks(HttpContext ctx, string rest)
        {
            string[] parts = rest.Split('/');
            if (parts.Length == 1 && ctx.Request.Query.TryGetValue("ids", out var idsText))
            {
                var ids = new List<int>();
                foreach (string id in idsText.ToString().Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
                {
                    if (!int.TryParse(id, System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out int n) || ids.Count >= 8)
                    {
                        await Json(ctx, 400, new { ok = false, error = "ids: numery znaków wodnych, np. 3,5 (do 8)" });
                        return;
                    }

                    ids.Add(n);
                }

                if (parts[0].Length is 0 or > 20 || !parts[0].All(c => char.IsAsciiLetterOrDigit(c) || c is '.' or '-' or '_'))
                {
                    await Json(ctx, 400, new { ok = false, error = "zły kanał" });
                    return;
                }

                object? chosen = await Watermarks.ForIds(ctx.RequestServices, parts[0], ids, ctx.RequestAborted);
                if (chosen is null)
                {
                    await Json(ctx, 404, new { ok = false, error = $"kanał {parts[0]} nieznany" });
                    return;
                }

                await Json(ctx, 200, new { ok = true, result = chosen });
                return;
            }

            if (parts.Length != 2 || parts[0].Length is 0 or > 20 || !parts[0].All(c => char.IsAsciiLetterOrDigit(c) || c is '.' or '-' or '_') ||
                !int.TryParse(parts[1], System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out int item))
            {
                await Json(ctx, 400, new { ok = false, error = "zły kanał albo numer pozycji" });
                return;
            }

            object? result = await Watermarks.ForItem(ctx.RequestServices, parts[0], item, ctx.RequestAborted);
            if (result is null)
            {
                await Json(ctx, 404, new { ok = false, error = $"pozycja {item} kanału {parts[0]} nieznana" });
                return;
            }

            await Json(ctx, 200, new { ok = true, result });
        }

        /// <summary>Typ zawartości obrazu zgodny z sygnaturą pliku.</summary>
        internal static bool ImageMatches(string ct, ReadOnlySpan<byte> b) => ct switch
        {
            "image/png" => b.StartsWith((ReadOnlySpan<byte>)[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
            "image/jpeg" => b.StartsWith((ReadOnlySpan<byte>)[0xFF, 0xD8, 0xFF]),
            "image/gif" => b.StartsWith("GIF87a"u8) || b.StartsWith("GIF89a"u8),
            "image/webp" => b.Length >= 12 && b.StartsWith("RIFF"u8) && b[8..12].SequenceEqual("WEBP"u8),
            _ => false,
        };

        private static bool TryQueue(IServiceProvider services, object request, out string? queue)
        {
            foreach (Type iface in request.GetType().GetInterfaces())
            {
                if (iface.Namespace?.StartsWith("MediatR", StringComparison.Ordinal) == true || !iface.Name.EndsWith("Request", StringComparison.Ordinal))
                {
                    continue;
                }

                Type writerType = typeof(System.Threading.Channels.ChannelWriter<>).MakeGenericType(iface);
                object? writer = services.GetService(writerType);
                if (writer is null)
                {
                    continue;
                }

                MethodInfo? tryWrite = writerType.GetMethod("TryWrite");
                if (tryWrite?.Invoke(writer, [request]) is true)
                {
                    queue = iface.Name;
                    return true;
                }
            }

            queue = null;
            return false;
        }

        private static Exception Inner(Exception e) => e is TargetInvocationException { InnerException: { } i } ? Inner(i) : e;

        private static Task Json(HttpContext ctx, int status, object body) =>
            Raw(ctx, status, JsonSerializer.SerializeToUtf8Bytes(body, Binder.Options));

        private static async Task Raw(HttpContext ctx, int status, byte[] bytes)
        {
            ctx.Response.StatusCode = status;
            ctx.Response.ContentType = "application/json; charset=utf-8";
            ctx.Response.ContentLength = bytes.Length;
            ctx.Response.Headers.CacheControl = "no-store";
            await ctx.Response.Body.WriteAsync(bytes);
        }
    }

    /// <summary>
    /// Klatkaż wyjściowy profilu kodowania wybrany przez operatora. Legacy wylicza klatkaż kanału zapytaniem
    /// GetChannelFramerate (tylko przy NormalizeFramerate: najniższy powyżej 23 kl./s z playoutu) i przekazuje go
    /// silnikowi Next (normalization.video.frame_rate) albo staremu potokowi. Most dokłada do MediatR filtr tylko
    /// na to zapytanie: gdy profil kanału ma ustawiony klatkaż, zwraca go zamiast wyliczenia legacy.
    /// Ustawienia leżą w pliku mostu (VIZRS_BRIDGE_DATA, domyślnie /config/vizrs-bridge/framerates.json),
    /// nie w bazie legacy. Typy legacy szukane po nazwie – inna wersja legacy = filtr nieaktywny (Problem), nie awaria.
    /// </summary>
    internal static class FrameRates
    {
        private const string RequestName = "ErsatzTV.Application.Channels.GetChannelFramerate, ErsatzTV.Application";
        private const string ChannelQueryName = "ErsatzTV.Application.Channels.GetChannelByNumber, ErsatzTV.Application";
        private const int MaxRate = 240; // jak ChannelConfigConverter.MaxNextFrameRate legacy

        private static readonly ConcurrentDictionary<int, string> Rates = new();
        private static readonly Lock FileLock = new();
        private static Type? _channelQuery;

        /// <summary>null – filtr działa; tekst – dlaczego nie (np. legacy zmienił zapytanie).</summary>
        public static string? Problem { get; private set; } = "filtr nie został zarejestrowany";

        private static string FilePath => Path.Combine(
            Environment.GetEnvironmentVariable("VIZRS_BRIDGE_DATA") is { Length: > 0 } d ? d : "/config/vizrs-bridge",
            "framerates.json");

        public static void Register(IServiceCollection services)
        {
            try
            {
                Type request = Type.GetType(RequestName, true)!;
                Type response = request.GetInterfaces()
                    .Single(i => i.IsGenericType && i.GetGenericTypeDefinition() == typeof(IRequest<>))
                    .GetGenericArguments()[0];
                if (!OptionConverterFactory.IsOption(response) || response.GetGenericArguments()[0].FullName != "ErsatzTV.FFmpeg.FrameRate")
                {
                    throw new InvalidOperationException($"GetChannelFramerate zwraca {response}, nie Option<FrameRate>");
                }

                if (request.GetProperty("ChannelNumber")?.PropertyType != typeof(string))
                {
                    throw new InvalidOperationException("GetChannelFramerate bez pola ChannelNumber");
                }

                Type frameRate = response.GetGenericArguments()[0];
                if (frameRate.GetConstructor([typeof(string)]) is null || response.GetMethod("Some", BindingFlags.Public | BindingFlags.Static, [frameRate]) is null)
                {
                    throw new InvalidOperationException("FrameRate albo Option w innej postaci");
                }

                _channelQuery = Type.GetType(ChannelQueryName, true)!;
                services.AddTransient(
                    typeof(IPipelineBehavior<,>).MakeGenericType(request, response),
                    typeof(FrameRateBehavior<,>).MakeGenericType(request, response));
                Problem = null;
                Load();
                Console.WriteLine($"[vizrs-bridge] klatkaż profili: filtr GetChannelFramerate aktywny, ustawione profile: {Rates.Count}");
            }
            catch (Exception e)
            {
                Problem = e.Message;
                Console.WriteLine($"[vizrs-bridge] klatkaż profili nieaktywny: {e.Message}");
            }
        }

        public static object Describe() => new
        {
            active = Problem is null,
            problem = Problem,
            rates = Rates.OrderBy(kv => kv.Key).ToDictionary(kv => kv.Key.ToString(System.Globalization.CultureInfo.InvariantCulture), kv => kv.Value),
        };

        /// <summary>Klatkaż „N” albo „N/D” w zakresie, który przyjmuje silnik Next (1–240 kl./s); null – poprawny.</summary>
        public static string? Invalid(string rate)
        {
            string[] parts = rate.Split('/');
            if (rate.Length > 20 || parts.Length > 2 || parts.Any(p => p.Length == 0 || !p.All(char.IsAsciiDigit)))
            {
                return "klatkaż: liczba całkowita albo ułamek N/D (np. 25, 30000/1001)";
            }

            long num = long.Parse(parts[0], System.Globalization.CultureInfo.InvariantCulture);
            long den = parts.Length == 2 ? long.Parse(parts[1], System.Globalization.CultureInfo.InvariantCulture) : 1;
            return num == 0 || den == 0 || num < den || num > den * MaxRate ? $"klatkaż poza zakresem 1–{MaxRate} kl./s" : null;
        }

        public static void Set(int profile, string? rate)
        {
            lock (FileLock)
            {
                if (rate is null)
                {
                    Rates.TryRemove(profile, out _);
                }
                else
                {
                    Rates[profile] = rate;
                }

                string path = FilePath;
                Directory.CreateDirectory(Path.GetDirectoryName(path)!);
                string tmp = path + ".tmp";
                File.WriteAllBytes(tmp, JsonSerializer.SerializeToUtf8Bytes(new SortedDictionary<int, string>(Rates)));
                File.Move(tmp, path, true);
            }
        }

        private static void Load()
        {
            string path = FilePath;
            if (!File.Exists(path))
            {
                return;
            }

            try
            {
                foreach ((int k, string v) in JsonSerializer.Deserialize<Dictionary<int, string>>(File.ReadAllBytes(path)) ?? [])
                {
                    if (k > 0 && Invalid(v) is null)
                    {
                        Rates[k] = v;
                    }
                }
            }
            catch (Exception e)
            {
                Console.WriteLine($"[vizrs-bridge] {path} nieczytelny ({e.Message}) – klatkaż liczy legacy");
            }
        }

        public static bool Any => !Rates.IsEmpty;

        /// <summary>Klatkaż profilu kanału albo null (profil bez ustawienia, kanał nieznany).</summary>
        public static async Task<string?> ForChannel(IServiceProvider services, string channel, CancellationToken ct)
        {
            if (_channelQuery is null)
            {
                return null;
            }

            object query = Activator.CreateInstance(_channelQuery, channel)!;
            object? found = await services.GetRequiredService<ISender>().Send(query, ct);
            object? vm = found?.GetType().GetProperty("Case")?.GetValue(found);
            return vm?.GetType().GetProperty("FFmpegProfileId")?.GetValue(vm) is int id && Rates.TryGetValue(id, out string? rate) ? rate : null;
        }

        /// <summary>Option&lt;FrameRate&gt;.Some(new FrameRate(rate)) przez refleksję.</summary>
        public static object Some(Type option, string rate)
        {
            Type frameRate = option.GetGenericArguments()[0];
            object value = Activator.CreateInstance(frameRate, rate)!;
            return option.GetMethod("Some", BindingFlags.Public | BindingFlags.Static, [frameRate])!.Invoke(null, [value])!;
        }
    }

    /// <summary>
    /// Znaki wodne, które legacy rysuje w płótnie grafiki pozycji (GetGraphicsCanvasStreamHandler): ta sama pozycja
    /// i kanał (LoadCanvasItem), ten sam wybór (IWatermarkSelector.SelectWatermarks) i to samo położenie
    /// (ImageElementBase.CalculateBounds) – przez refleksję, bez zmian w legacy. Nakładka vizrs-ffmpeg rysuje je sama,
    /// gdy płótno z elementem VizRS zastępuje klatkami sidecara. Legacy w innej postaci – wyjątek (500), a nakładka
    /// zostaje bez znaków wodnych, jak dawniej.
    /// </summary>
    internal static class Watermarks
    {
        private const BindingFlags Any = BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Static;

        private static Type Find(string name, string assembly) =>
            Type.GetType($"{name}, {assembly}", false) ?? throw new InvalidOperationException($"legacy bez {name}");

        private static MethodInfo Method(Type type, string name, int parameters) =>
            type.GetMethods(Any).FirstOrDefault(m => m.Name == name && m.GetParameters().Length == parameters)
            ?? throw new InvalidOperationException($"legacy bez {type.Name}.{name}");

        private static object? Get(object? o, string property) => o?.GetType().GetProperty(property)?.GetValue(o);

        private static Exception Inner(Exception e) => e is TargetInvocationException { InnerException: { } i } ? Inner(i) : e;

        /// <summary>MediaItemExtensions.GetHeadVersion(MediaItem) z ErsatzTV.Core; null – brak.</summary>
        private static readonly Lazy<MethodInfo?> HeadVersion = new(() =>
        {
            Type? media = Type.GetType("ErsatzTV.Core.Domain.MediaItem, ErsatzTV.Core", false);
            Type[] types;
            try
            {
                types = media?.Assembly.GetTypes() ?? [];
            }
            catch (ReflectionTypeLoadException e)
            {
                types = e.Types.Where(t => t is not null).ToArray()!;
            }

            return types.Where(t => t is { IsAbstract: true, IsSealed: true })
                .SelectMany(t => t.GetMethods(BindingFlags.Public | BindingFlags.Static))
                .FirstOrDefault(m => m.Name == "GetHeadVersion" && m.GetParameters() is [{ } p] && p.ParameterType == media);
        });

        /// <summary>Wartość Option&lt;T&gt; z LanguageExt albo null (None).</summary>
        private static object? Case(object? option) => Get(option, "Case");

        private static async Task<object?> Await(object? task)
        {
            if (task is not Task t)
            {
                throw new InvalidOperationException("legacy: oczekiwano zadania");
            }

            await t;
            return Get(t, "Result");
        }

        /// <summary>null – pozycja albo kanał nieznane.</summary>
        public static async Task<object?> ForItem(IServiceProvider services, string channel, int item, CancellationToken ct)
        {
            Type handler = Find("ErsatzTV.Application.Streaming.GetGraphicsCanvasStreamHandler", "ErsatzTV.Application");
            Type request = Find("ErsatzTV.Application.Streaming.GetGraphicsCanvasStream", "ErsatzTV.Application");
            Type tv = Find("ErsatzTV.Infrastructure.Data.TvContext", "ErsatzTV.Infrastructure");
            Type selectorType = Find("ErsatzTV.Core.Interfaces.FFmpeg.IWatermarkSelector", "ErsatzTV.Core");
            Type factoryType = Find("Microsoft.EntityFrameworkCore.IDbContextFactory`1", "Microsoft.EntityFrameworkCore").MakeGenericType(tv);
            MethodInfo load = Method(handler, "LoadCanvasItem", 3);

            // Zapytanie o płótno: tylko kanał i pozycja są potrzebne do LoadCanvasItem, reszta domyślna.
            ConstructorInfo ctor = request.GetConstructors().OrderByDescending(c => c.GetParameters().Length).First();
            object?[] values = ctor.GetParameters().Select(p => p.Name switch
            {
                "ChannelNumber" => channel,
                "PlayoutItemId" => (object)item,
                _ => p.ParameterType.IsValueType ? Activator.CreateInstance(p.ParameterType) : null,
            }).ToArray();
            object query = ctor.Invoke(values);

            object factory = services.GetRequiredService(factoryType);
            object db = factoryType.GetMethod("CreateDbContext", Type.EmptyTypes)!.Invoke(factory, null)!;
            object? canvasItem;
            try
            {
                canvasItem = Case(await Await(load.Invoke(null, [db, query, ct])));
            }
            finally
            {
                if (db is IAsyncDisposable d)
                {
                    await d.DisposeAsync();
                }
            }

            if (canvasItem is null)
            {
                return null;
            }

            object channelObj = Get(canvasItem, "Channel") ?? throw new InvalidOperationException("legacy: CanvasItem bez Channel");
            object playoutItem = Get(canvasItem, "PlayoutItem") ?? throw new InvalidOperationException("legacy: CanvasItem bez PlayoutItem");
            object? global = Get(canvasItem, "GlobalWatermark");
            DateTimeOffset now = DateTimeOffset.Now;

            object selector = services.GetRequiredService(selectorType);
            MethodInfo select = selectorType.GetMethod("SelectWatermarks") ?? throw new InvalidOperationException("legacy bez SelectWatermarks");
            var selected = (System.Collections.IEnumerable)select.Invoke(selector, [global, channelObj, playoutItem, now, false])!;

            object profile = Get(channelObj, "FFmpegProfile") ?? throw new InvalidOperationException("legacy: kanał bez profilu");
            object frame = Get(profile, "Resolution") ?? throw new InvalidOperationException("legacy: profil bez rozdzielczości");
            int width = (int)Get(frame, "Width")!, height = (int)Get(frame, "Height")!;

            var list = new List<object>();
            foreach (object options in selected)
            {
                object? watermark = Get(options, "Watermark");
                string? image = Get(options, "ImagePath") as string;
                if (watermark is null || string.IsNullOrWhiteSpace(image))
                {
                    continue;
                }

                object? bounds = Bounds(profile, frame, playoutItem, watermark, image);
                if (bounds is null)
                {
                    Console.WriteLine($"[vizrs-bridge] znak wodny {Get(watermark, "Name")}: brak obrazu {image} – pominięty");
                    continue;
                }

                list.Add(new
                {
                    name = Get(watermark, "Name") as string,
                    image,
                    x = (int)Get(bounds, "Left")!,
                    y = (int)Get(bounds, "Top")!,
                    width = (int)Get(bounds, "Width")!,
                    height = (int)Get(bounds, "Height")!,
                    opacity = Convert.ToDouble(Get(watermark, "Opacity"), System.Globalization.CultureInfo.InvariantCulture) / 100.0,
                    mode = Get(watermark, "Mode")?.ToString(),
                    frequency_seconds = Convert.ToDouble(Get(watermark, "FrequencyMinutes"), System.Globalization.CultureInfo.InvariantCulture) * 60,
                    duration_seconds = Convert.ToDouble(Get(watermark, "DurationSeconds"), System.Globalization.CultureInfo.InvariantCulture),
                    z_index = Get(watermark, "ZIndex"),
                });
            }

            return new { width, height, time_of_day = now.TimeOfDay.TotalSeconds, watermarks = list };
        }

        /// <summary>
        /// Wybrane znaki wodne (ID) w kadrze kanału – na czas przejęcia przez live ingest (obraz studia wypełnia kadr,
        /// więc „wewnątrz treści” = cały kadr); obraz jak przy znaku pozycji (GetWatermarkOptions). null – kanał nieznany.
        /// Znak nieznany albo bez obrazu jest pomijany.
        /// </summary>
        public static async Task<object?> ForIds(IServiceProvider services, string channel, IReadOnlyList<int> ids, CancellationToken ct)
        {
            Type tv = Find("ErsatzTV.Infrastructure.Data.TvContext", "ErsatzTV.Infrastructure");
            Type channelType = Find("ErsatzTV.Core.Domain.Channel", "ErsatzTV.Core");
            Type watermarkType = Find("ErsatzTV.Core.Domain.ChannelWatermark", "ErsatzTV.Core");
            Type selectorType = Find("ErsatzTV.Core.Interfaces.FFmpeg.IWatermarkSelector", "ErsatzTV.Core");
            Type factoryType = Find("Microsoft.EntityFrameworkCore.IDbContextFactory`1", "Microsoft.EntityFrameworkCore").MakeGenericType(tv);
            Type efx = Find("Microsoft.EntityFrameworkCore.EntityFrameworkQueryableExtensions", "Microsoft.EntityFrameworkCore");
            Type optionType = Find("LanguageExt.Option`1", "LanguageExt.Core").MakeGenericType(watermarkType);

            // Encje przez DbContext.Set<T>() z Include po nazwie (jak LoadCanvasItem: profil z rozdzielczością, grafika kanału).
            MethodInfo includeByName = efx.GetMethods(Any).First(m =>
                m.Name == "Include" && m.GetParameters() is [_, { ParameterType: var p }] && p == typeof(string));
            MethodInfo noTracking = efx.GetMethods(Any).First(m => m.Name == "AsNoTracking" && m.GetParameters().Length == 1);
            MethodInfo set = tv.GetMethods().First(m => m.Name == "Set" && m.IsGenericMethodDefinition && m.GetParameters().Length == 0);

            object factory = services.GetRequiredService(factoryType);
            object db = factoryType.GetMethod("CreateDbContext", Type.EmptyTypes)!.Invoke(factory, null)!;
            object? channelObj;
            var watermarks = new List<object>();
            try
            {
                object channels = noTracking.MakeGenericMethod(channelType).Invoke(null, [set.MakeGenericMethod(channelType).Invoke(db, null)])!;
                foreach (string path in new[] { "FFmpegProfile.Resolution", "Artwork" })
                {
                    channels = includeByName.MakeGenericMethod(channelType).Invoke(null, [channels, path])!;
                }

                channelObj = ((System.Collections.IEnumerable)channels).Cast<object>().FirstOrDefault(c => Get(c, "Number") as string == channel);
                if (channelObj is not null && ids.Count > 0)
                {
                    object all = noTracking.MakeGenericMethod(watermarkType).Invoke(null, [set.MakeGenericMethod(watermarkType).Invoke(db, null)])!;
                    var byId = ((System.Collections.IEnumerable)all).Cast<object>().ToDictionary(w => (int)Get(w, "Id")!);
                    watermarks.AddRange(ids.Where(byId.ContainsKey).Select(id => byId[id]));
                }
            }
            finally
            {
                if (db is IAsyncDisposable d)
                {
                    await d.DisposeAsync();
                }
            }

            if (channelObj is null)
            {
                return null;
            }

            object profile = Get(channelObj, "FFmpegProfile") ?? throw new InvalidOperationException("legacy: kanał bez profilu");
            object frame = Get(profile, "Resolution") ?? throw new InvalidOperationException("legacy: profil bez rozdzielczości");
            int width = (int)Get(frame, "Width")!, height = (int)Get(frame, "Height")!;
            object selector = services.GetRequiredService(selectorType);
            MethodInfo options = selectorType.GetMethod("GetWatermarkOptions") ?? throw new InvalidOperationException("legacy bez GetWatermarkOptions");
            MethodInfo some = optionType.GetMethods(BindingFlags.Public | BindingFlags.Static).First(m => m.Name == "Some" && m.GetParameters().Length == 1);
            object none = optionType.GetField("None", BindingFlags.Public | BindingFlags.Static)?.GetValue(null)
                          ?? optionType.GetProperty("None", BindingFlags.Public | BindingFlags.Static)?.GetValue(null)
                          ?? Activator.CreateInstance(optionType)!;

            var list = new List<object>();
            foreach (object watermark in watermarks)
            {
                object? chosen = Case(options.Invoke(selector, [channelObj, some.Invoke(null, [watermark]), none, false]));
                string? image = Get(chosen, "ImagePath") as string;
                if (string.IsNullOrWhiteSpace(image))
                {
                    Console.WriteLine($"[vizrs-bridge] znak wodny {Get(watermark, "Name")}: brak obrazu – pominięty");
                    continue;
                }

                object? bounds = Bounds(profile, frame, null, watermark, image);
                if (bounds is null)
                {
                    Console.WriteLine($"[vizrs-bridge] znak wodny {Get(watermark, "Name")}: brak obrazu {image} – pominięty");
                    continue;
                }

                list.Add(Entry(watermark, image, bounds));
            }

            return new { width, height, time_of_day = DateTimeOffset.Now.TimeOfDay.TotalSeconds, watermarks = list };
        }

        /// <summary>Znak wodny w odpowiedzi mostu (vizrs-ffmpeg, src/overlay/watermark.rs).</summary>
        private static object Entry(object watermark, string image, object bounds) => new
        {
            name = Get(watermark, "Name") as string,
            image,
            x = (int)Get(bounds, "Left")!,
            y = (int)Get(bounds, "Top")!,
            width = (int)Get(bounds, "Width")!,
            height = (int)Get(bounds, "Height")!,
            opacity = Convert.ToDouble(Get(watermark, "Opacity"), System.Globalization.CultureInfo.InvariantCulture) / 100.0,
            mode = Get(watermark, "Mode")?.ToString(),
            frequency_seconds = Convert.ToDouble(Get(watermark, "FrequencyMinutes"), System.Globalization.CultureInfo.InvariantCulture) * 60,
            duration_seconds = Convert.ToDouble(Get(watermark, "DurationSeconds"), System.Globalization.CultureInfo.InvariantCulture),
            z_index = Get(watermark, "ZIndex"),
        };

        /// <summary>Prostokąt znaku wodnego w kadrze kanału (SKRectI), jak w WatermarkElement; null – obraz nieczytelny.</summary>
        private static object? Bounds(object profile, object frame, object? playoutItem, object watermark, string image)
        {
            Type region = Find("ErsatzTV.Infrastructure.Streaming.Graphics.CanvasRegionCalculator", "ErsatzTV.Infrastructure");
            Type element = Find("ErsatzTV.Infrastructure.Streaming.Graphics.ImageElementBase", "ErsatzTV.Infrastructure");
            Type context = Find("ErsatzTV.Infrastructure.Streaming.Graphics.GraphicsEngineContextFactory", "ErsatzTV.Infrastructure");

            object? size = Case(Method(region, "ImageSize", 1).Invoke(null, [image]));
            if (size is null)
            {
                return null;
            }

            // Kadr treści bez pasów (skalowanie z pasami, „wewnątrz treści”): wg wersji materiału, jak w legacy;
            // bez niej (legacy w innej postaci, materiał bez wersji) – cały kadr.
            object square = frame;
            try
            {
                if (Get(playoutItem, "MediaItem") is { } media && HeadVersion.Value?.Invoke(null, [media]) is { } version)
                {
                    square = Method(context, "SquarePixelFrameSize", 2).Invoke(null, [profile, version]) ?? frame;
                }
            }
            catch (Exception e)
            {
                Console.WriteLine($"[vizrs-bridge] znak wodny: kadr treści nieznany ({Inner(e).Message}) – cały kadr");
            }

            string sizeName = Get(watermark, "Size")?.ToString() ?? string.Empty;
            return Method(element, "CalculateBounds", 10).Invoke(
                null,
                [
                    square,
                    frame,
                    Get(size, "Width"),
                    Get(size, "Height"),
                    Get(watermark, "Location"),
                    sizeName == "Scaled",
                    Get(watermark, "WidthPercent"),
                    Get(watermark, "HorizontalMarginPercent"),
                    Get(watermark, "VerticalMarginPercent"),
                    Get(watermark, "PlaceWithinSourceContent"),
                ]);
        }
    }

    /// <summary>Filtr MediatR na GetChannelFramerate (rejestrowany tylko dla tego zapytania, FrameRates.Register).</summary>
    public sealed class FrameRateBehavior<TRequest, TResponse>(IServiceProvider services) : IPipelineBehavior<TRequest, TResponse>
        where TRequest : notnull
    {
        public async Task<TResponse> Handle(TRequest request, RequestHandlerDelegate<TResponse> next, CancellationToken cancellationToken)
        {
            if (FrameRates.Any && typeof(TRequest).GetProperty("ChannelNumber")?.GetValue(request) is string channel)
            {
                try
                {
                    if (await FrameRates.ForChannel(services, channel, cancellationToken) is { } rate)
                    {
                        Console.WriteLine($"[vizrs-bridge] kanał {channel}: klatkaż {rate} (profil kodowania, panel)");
                        return (TResponse)FrameRates.Some(typeof(TResponse), rate);
                    }
                }
                catch (Exception e) when (e is not OperationCanceledException)
                {
                    Console.WriteLine($"[vizrs-bridge] kanał {channel}: klatkaż profilu pominięty ({e.Message}) – liczy legacy");
                }
            }

            return await next();
        }
    }

    /// <summary>Komendy i zapytania legacy (MediatR IBaseRequest) dostępne z białej listy.</summary>
    internal sealed class Registry
    {
        public Dictionary<string, Type> Allowed { get; } = new(StringComparer.Ordinal);
        public List<string> Missing { get; } = [];
        public int KnownCount { get; private set; }

        public static Registry Load()
        {
            var reg = new Registry();
            var known = new Dictionary<string, Type>(StringComparer.Ordinal);
            var duplicate = new HashSet<string>(StringComparer.Ordinal);
            Assembly app;
            try
            {
                app = Assembly.Load("ErsatzTV.Application");
            }
            catch (Exception e)
            {
                Console.WriteLine($"[vizrs-bridge] brak ErsatzTV.Application: {e.Message}");
                return reg;
            }

            Type[] types;
            try
            {
                types = app.GetTypes();
            }
            catch (ReflectionTypeLoadException e)
            {
                types = e.Types.Where(t => t is not null).ToArray()!;
            }

            foreach (Type t in types)
            {
                if (t is { IsClass: true, IsAbstract: false, IsGenericTypeDefinition: false, IsPublic: true } && typeof(IBaseRequest).IsAssignableFrom(t))
                {
                    if (!known.TryAdd(t.Name, t))
                    {
                        duplicate.Add(t.Name);
                    }
                }
            }

            foreach (string d in duplicate)
            {
                known.Remove(d);
            }

            reg.KnownCount = known.Count;

            string file = Environment.GetEnvironmentVariable("VIZRS_BRIDGE_COMMANDS")
                          ?? Path.Combine(Path.GetDirectoryName(typeof(Registry).Assembly.Location) ?? ".", "commands.txt");
            if (!File.Exists(file))
            {
                Console.WriteLine($"[vizrs-bridge] brak białej listy {file} – żadna komenda nie jest dozwolona");
                return reg;
            }

            foreach (string raw in File.ReadAllLines(file))
            {
                string line = raw.Split('#')[0].Trim();
                if (line.Length == 0)
                {
                    continue;
                }

                if (known.TryGetValue(line, out Type? t))
                {
                    reg.Allowed[line] = t;
                }
                else
                {
                    reg.Missing.Add(line);
                }
            }

            return reg;
        }

        public object Describe() =>
            Allowed.OrderBy(p => p.Key, StringComparer.Ordinal).Select(p => new
            {
                name = p.Key,
                kind = p.Value.Namespace?.EndsWith(".Queries", StringComparison.Ordinal) == true ? "query" : "command",
                parameters = Binder.Constructor(p.Value)?.GetParameters().Select(x => new
                {
                    name = x.Name,
                    type = Binder.TypeName(x.ParameterType),
                    optional = x.HasDefaultValue || Binder.IsNullable(x.ParameterType),
                    values = Binder.EnumValues(x.ParameterType),
                }) ?? [],
            }).ToList();
    }

    /// <summary>JSON -> rekord komendy: wybór konstruktora po nazwach parametrów, braki = wartości domyślne.</summary>
    internal static class Binder
    {
        public static readonly JsonSerializerOptions Options = Create();

        private static readonly ConcurrentDictionary<Type, ConstructorInfo?> Ctors = new();

        private static JsonSerializerOptions Create()
        {
            var o = new JsonSerializerOptions
            {
                PropertyNameCaseInsensitive = true,
                PropertyNamingPolicy = null, // nazwy pól jak w legacy (PascalCase), zgodne z /vizrs-bridge/commands
                Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
                ReferenceHandler = ReferenceHandler.IgnoreCycles,
                NumberHandling = JsonNumberHandling.AllowReadingFromString,
                MaxDepth = 64,
            };
            o.Converters.Add(new JsonStringEnumConverter());
            o.Converters.Add(new OptionConverterFactory());
            o.Converters.Add(new RuntimeTypeConverterFactory());
            return o;
        }

        public static ConstructorInfo? Constructor(Type t) =>
            Ctors.GetOrAdd(t, x => x.GetConstructors().OrderByDescending(c => c.GetParameters().Length).FirstOrDefault());

        public static object Bind(Type type, JsonElement args)
        {
            var props = new Dictionary<string, JsonElement>(StringComparer.OrdinalIgnoreCase);
            foreach (JsonProperty p in args.EnumerateObject())
            {
                props[p.Name] = p.Value;
            }

            // najpierw konstruktor, który pokrywa wszystkie wymagane parametry i najwięcej podanych pól
            ConstructorInfo? best = null;
            int bestScore = -1;
            foreach (ConstructorInfo c in type.GetConstructors())
            {
                ParameterInfo[] ps = c.GetParameters();
                if (ps.Any(p => !props.ContainsKey(p.Name!) && !p.HasDefaultValue && !IsNullable(p.ParameterType) && !p.ParameterType.IsValueType && p.ParameterType != typeof(string) && EmptyCollection(p.ParameterType) is null))
                {
                    continue;
                }

                int score = ps.Count(p => props.ContainsKey(p.Name!)) * 100 - ps.Count(p => !props.ContainsKey(p.Name!) && !p.HasDefaultValue);
                if (score > bestScore)
                {
                    best = c;
                    bestScore = score;
                }
            }

            if (best is null)
            {
                throw new ArgumentException("brak pasującego konstruktora – podaj wszystkie wymagane pola (GET /vizrs-bridge/commands)");
            }

            var values = new List<object?>();
            var used = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (ParameterInfo p in best.GetParameters())
            {
                if (props.TryGetValue(p.Name!, out JsonElement el))
                {
                    used.Add(p.Name!);
                    try
                    {
                        values.Add(el.Deserialize(p.ParameterType, Options));
                    }
                    catch (Exception e)
                    {
                        throw new ArgumentException($"pole '{p.Name}' ({TypeName(p.ParameterType)}): {e.Message}");
                    }
                }
                else if (p.HasDefaultValue)
                {
                    values.Add(p.DefaultValue);
                }
                else if (p.ParameterType == typeof(string))
                {
                    values.Add(string.Empty);
                }
                else if (EmptyCollection(p.ParameterType) is { } empty)
                {
                    values.Add(empty);
                }
                else
                {
                    values.Add(p.ParameterType.IsValueType ? Activator.CreateInstance(p.ParameterType) : null);
                }
            }

            object obj = best.Invoke(values.ToArray());

            // pola spoza konstruktora (init/set), np. BuildPlayout.Start
            foreach (KeyValuePair<string, JsonElement> kv in props)
            {
                if (used.Contains(kv.Key))
                {
                    continue;
                }

                PropertyInfo? prop = type.GetProperty(kv.Key, BindingFlags.Public | BindingFlags.Instance | BindingFlags.IgnoreCase);
                if (prop is null || !prop.CanWrite)
                {
                    throw new ArgumentException($"nieznane pole '{kv.Key}'");
                }

                prop.SetValue(obj, kv.Value.Deserialize(prop.PropertyType, Options));
            }

            return obj;
        }

        /// <summary>Pusta lista/tablica dla brakującego pola kolekcji (legacy nie przyjmuje null).</summary>
        public static object? EmptyCollection(Type t)
        {
            if (t.IsArray)
            {
                return Array.CreateInstance(t.GetElementType()!, 0);
            }

            if (t.IsGenericType && t.GetGenericArguments().Length == 1)
            {
                Type list = typeof(List<>).MakeGenericType(t.GetGenericArguments()[0]);
                return t.IsAssignableFrom(list) ? Activator.CreateInstance(list) : null;
            }

            return null;
        }

        public static bool IsNullable(Type t) => Nullable.GetUnderlyingType(t) is not null || OptionConverterFactory.IsOption(t);

        public static string TypeName(Type t)
        {
            Type? u = Nullable.GetUnderlyingType(t);
            if (u is not null)
            {
                return TypeName(u) + "?";
            }

            if (OptionConverterFactory.IsOption(t))
            {
                return TypeName(t.GetGenericArguments()[0]) + "?";
            }

            if (t.IsGenericType)
            {
                return t.Name[..t.Name.IndexOf('`')] + "<" + string.Join(", ", t.GetGenericArguments().Select(TypeName)) + ">";
            }

            return t.Name;
        }

        public static string[]? EnumValues(Type t)
        {
            Type e = Nullable.GetUnderlyingType(t) ?? t;
            return e.IsEnum ? Enum.GetNames(e) : null;
        }
    }

    /// <summary>Wyniki legacy (LanguageExt Either/Option) -> {ok, result | error}. Bez zależności od LanguageExt.</summary>
    internal static class Results
    {
        public static object Unwrap(object? result)
        {
            if (result is null)
            {
                return new { ok = true, result = (object?)null };
            }

            Type t = result.GetType();
            string? def = t.IsGenericType ? t.GetGenericTypeDefinition().FullName : null;

            if (def == "LanguageExt.Either`2")
            {
                bool isLeft = (bool)(t.GetProperty("IsLeft")?.GetValue(result) ?? false);
                object? value = t.GetProperty("Case")?.GetValue(result);
                return isLeft ? new { ok = false, error = ErrorText(value) } : new { ok = true, result = Plain(value) };
            }

            if (def == "LanguageExt.Option`1")
            {
                object? value = t.GetProperty("Case")?.GetValue(result);
                Type inner = t.GetGenericArguments()[0];
                if (IsError(inner))
                {
                    return value is null ? new { ok = true, result = (object?)null } : new { ok = false, error = ErrorText(value) };
                }

                return new { ok = true, result = Plain(value) };
            }

            return new { ok = true, result = Plain(result) };
        }

        private static object? Plain(object? v) => v?.GetType().FullName == "LanguageExt.Unit" ? null : v;

        private static bool IsError(Type t)
        {
            for (Type? x = t; x is not null; x = x.BaseType)
            {
                if (x.Name == "BaseError")
                {
                    return true;
                }
            }

            return false;
        }

        private static string ErrorText(object? e)
        {
            if (e is null)
            {
                return "nieznany błąd";
            }

            object? v = e.GetType().GetProperty("Value")?.GetValue(e);
            return v?.ToString() ?? e.ToString() ?? "nieznany błąd";
        }
    }

    /// <summary>LanguageExt Option&lt;T&gt; jako wartość albo null (refleksja, bez odwołania do LanguageExt przy kompilacji).</summary>
    internal sealed class OptionConverterFactory : JsonConverterFactory
    {
        public static bool IsOption(Type t) => t.IsGenericType && t.GetGenericTypeDefinition().FullName == "LanguageExt.Option`1";

        public override bool CanConvert(Type typeToConvert) => IsOption(typeToConvert);

        public override JsonConverter CreateConverter(Type typeToConvert, JsonSerializerOptions options) =>
            (JsonConverter)Activator.CreateInstance(typeof(OptionConverter<>).MakeGenericType(typeToConvert))!;

        private sealed class OptionConverter<TOption> : JsonConverter<TOption>
        {
            private static readonly Type Inner = typeof(TOption).GetGenericArguments()[0];
            private static readonly PropertyInfo Case = typeof(TOption).GetProperty("Case")!;
            private static readonly object None = typeof(TOption).GetField("None", BindingFlags.Public | BindingFlags.Static)!.GetValue(null)!;
            private static readonly MethodInfo Some = typeof(TOption).GetMethod("Some", BindingFlags.Public | BindingFlags.Static, [Inner])!;

            public override TOption Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
            {
                if (reader.TokenType == JsonTokenType.Null)
                {
                    return (TOption)None;
                }

                object? v = JsonSerializer.Deserialize(ref reader, Inner, options);
                return (TOption)(v is null ? None : Some.Invoke(null, [v])!);
            }

            public override void Write(Utf8JsonWriter writer, TOption value, JsonSerializerOptions options)
            {
                object? v = Case.GetValue(value);
                if (v is null)
                {
                    writer.WriteNullValue();
                }
                else
                {
                    JsonSerializer.Serialize(writer, v, v.GetType(), options);
                }
            }

            public override bool HandleNull => true;
        }
    }

    /// <summary>
    /// Abstrakcyjne typy legacy (np. ProgramScheduleItemViewModel) zapisywane po typie rzeczywistym – inaczej
    /// System.Text.Json pisze tylko pola typu deklarowanego i gubi pola podtypów (np. Count, PlayoutDuration).
    /// Tylko zapis; odczyt typu abstrakcyjnego i tak nie jest możliwy.
    /// </summary>
    internal sealed class RuntimeTypeConverterFactory : JsonConverterFactory
    {
        public override bool CanConvert(Type t) =>
            t.IsClass && t.IsAbstract && t.Namespace?.StartsWith("ErsatzTV", StringComparison.Ordinal) == true;

        public override JsonConverter CreateConverter(Type typeToConvert, JsonSerializerOptions options) =>
            (JsonConverter)Activator.CreateInstance(typeof(RuntimeTypeConverter<>).MakeGenericType(typeToConvert))!;

        private sealed class RuntimeTypeConverter<T> : JsonConverter<T>
        {
            public override T Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options) =>
                throw new NotSupportedException($"typ abstrakcyjny {typeToConvert.Name} – podaj typ konkretny");

            public override void Write(Utf8JsonWriter writer, T value, JsonSerializerOptions options) =>
                JsonSerializer.Serialize(writer, value, value!.GetType(), options);
        }
    }
}
