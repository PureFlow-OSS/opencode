using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Options;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

sealed class ExternalDeliveryOptions
{
  public bool Enabled { get; set; }
  public string? TeamId { get; set; }
  public string? RaitecTeamId { get; set; }
  public LiteLLMBetaOptions LiteLLM { get; set; } = new() { BaseUrl = "https://proxy.aifactory.at" };
}

static class ExternalDelivery
{
  public const string PublicBaseUrl = "https://opencode.aifactory.at";
  public const string PackageMarker = "opencode-external-release";
  public const string RaitecPackageMarker = "opencode-raitec-customer-release";
  const string RaitecPath = "/opencode/raitec-customer";

  public static string BaseUrl(UpdaterChannel channel) =>
    PublicBaseUrl + (channel == UpdaterChannel.RaitecCustomer ? RaitecPath : "/opencode");
  const string Host = "opencode.aifactory.at";
  public const string KeyHeader = "X-OpenCode-AiFactory-Api-Key";
  static readonly object ChannelKey = new();
  static readonly HashSet<string> Endpoints = new(StringComparer.OrdinalIgnoreCase)
  {
    "/opencode/version", "/opencode/url", "/opencode/config", "/opencode/latest.json", "/opencode/changelog.md",
    "/opencode/provider-config.json", "/opencode/modelcards.json", "/opencode/mcp-store.json", "/opencode/plugin-store.json",
  };

  public static UpdaterChannel? Channel(HttpContext context) => context.Items[ChannelKey] is UpdaterChannel channel ? channel : null;

  public static void UseExternalDelivery(this WebApplication app)
  {
    var settings = app.Services.GetRequiredService<IOptions<ExternalDeliveryOptions>>().Value;
    var cache = app.Services.GetRequiredService<IMemoryCache>();
    var clients = app.Services.GetRequiredService<IHttpClientFactory>();
    app.Use(async (context, next) =>
    {
      var request = context.Request;
      if (!request.Host.Host.Equals(Host, StringComparison.OrdinalIgnoreCase))
      {
        await next();
        return;
      }

      context.Response.Headers.CacheControl = "private, no-store";
      var raitec = request.Path.StartsWithSegments(RaitecPath, out var suffix);
      var channel = raitec ? UpdaterChannel.RaitecCustomer : UpdaterChannel.External;
      if (raitec) request.Path = "/opencode" + suffix;
      var path = request.Path.Value?.TrimEnd('/') ?? "";
      var feedAsset = request.Path.StartsWithSegments("/opencode/feed", out var asset)
        && !string.IsNullOrEmpty(asset.Value)
        && System.Text.RegularExpressions.Regex.IsMatch(asset.Value, @"\A/[a-zA-Z0-9][a-zA-Z0-9._+ -]*\z")
        && !asset.Value.Contains("..", StringComparison.Ordinal);
      if (!settings.Enabled || raitec && string.IsNullOrWhiteSpace(settings.RaitecTeamId) || !HttpMethods.IsGet(request.Method) || (!Endpoints.Contains(path) && !feedAsset))
      {
        context.Response.StatusCode = StatusCodes.Status404NotFound;
        return;
      }

      var key = request.Headers[KeyHeader].ToString().Trim();
      if (!await IsValidKeyAsync(key, channel, settings, clients, cache, context.RequestAborted))
      {
        if (path.Equals("/opencode/url", StringComparison.OrdinalIgnoreCase))
          await context.Response.WriteAsync($"{BaseUrl(channel)}/feed", context.RequestAborted);
        else if (path.Equals("/opencode/version", StringComparison.OrdinalIgnoreCase))
        {
          var version = request.Headers["X-OpenCode-Version"].ToString();
          if (!System.Text.RegularExpressions.Regex.IsMatch(version, @"\A\d+\.\d+\.\d+(?:[-+][\da-zA-Z.+-]+)?\z")) version = "0.0.0";
          context.Response.Headers["X-OpenCode-Delivery-Stopped"] = "true";
          await context.Response.WriteAsync(version, context.RequestAborted);
        }
        else context.Response.StatusCode = StatusCodes.Status401Unauthorized;
        return;
      }

      context.Items[ChannelKey] = channel;
      // The internal global stores may contain private endpoints or packages. External MCPs are managed per stage.
      if (path.Equals("/opencode/mcp-store.json", StringComparison.OrdinalIgnoreCase)
        || path.Equals("/opencode/plugin-store.json", StringComparison.OrdinalIgnoreCase))
      {
        await context.Response.WriteAsJsonAsync(Array.Empty<object>(), context.RequestAborted);
        return;
      }
      await next();
    });
  }

  static async Task<bool> IsValidKeyAsync(string key, UpdaterChannel channel, ExternalDeliveryOptions settings, IHttpClientFactory clients, IMemoryCache cache, CancellationToken cancellationToken)
  {
    if (key.Length is 0 or > 1024 || key.Any(char.IsWhiteSpace)) return false;
    var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(key)));
    var cacheKey = ("external-litellm-key", channel, hash);
    if (cache.TryGetValue(cacheKey, out bool valid)) return valid;
    var url = $"{settings.LiteLLM.BaseUrl.TrimEnd('/')}/{settings.LiteLLM.KeyInfoPath.TrimStart('/')}";
    if (!Uri.TryCreate(url, UriKind.Absolute, out var endpoint) || endpoint.Scheme is not ("https" or "http")) return false;

    using var message = new HttpRequestMessage(HttpMethod.Get, endpoint);
    message.Headers.Authorization = new AuthenticationHeaderValue("Bearer", key);
    try
    {
      using var response = await clients.CreateClient("external-litellm").SendAsync(message, cancellationToken);
      if (!response.IsSuccessStatusCode) return false;
      using var body = await JsonDocument.ParseAsync(await response.Content.ReadAsStreamAsync(cancellationToken), cancellationToken: cancellationToken);
      if (body.RootElement.ValueKind != JsonValueKind.Object || !body.RootElement.TryGetProperty("info", out var info)
        || info.ValueKind != JsonValueKind.Object) return false;
      if (info.TryGetProperty("blocked", out var blocked) && blocked.ValueKind == JsonValueKind.True) return false;
      var team = info.TryGetProperty("team_id", out var value) && value.ValueKind == JsonValueKind.String
        ? value.GetString() : null;
      var raitecTeam = settings.RaitecTeamId?.Trim();
      if (channel == UpdaterChannel.RaitecCustomer)
      {
        if (string.IsNullOrEmpty(raitecTeam) || team != raitecTeam) return false;
      }
      else if ((!string.IsNullOrEmpty(raitecTeam) && team == raitecTeam)
        || (!string.IsNullOrWhiteSpace(settings.TeamId) && team != settings.TeamId.Trim())) return false;
      cache.Set(cacheKey, true, TimeSpan.FromMinutes(2));
      return true;
    }
    catch (Exception error) when (error is HttpRequestException or JsonException || error is OperationCanceledException && !cancellationToken.IsCancellationRequested)
    {
      return false;
    }
  }
}
