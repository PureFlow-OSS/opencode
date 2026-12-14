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
  public const string InternalPath = "/opencode/internal";
  const string RaitecPath = "/opencode/raitec-customer";

  public static string BaseUrl(UpdaterChannel channel) =>
    PublicBaseUrl + (channel == UpdaterChannel.RaitecCustomer ? RaitecPath : "/opencode");
  const string Host = "opencode.aifactory.at";
  public const string KeyHeader = "X-OpenCode-AiFactory-Api-Key";
  static readonly object ChannelKey = new();
  static readonly object TeamKey = new();
  public static string? Team(HttpContext context) => context.Items[TeamKey] as string;
  public static bool IsPublic(HttpContext context) => Channel(context).HasValue;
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
    var networkLog = app.Services.GetRequiredService<ILoggerFactory>().CreateLogger("UpdaterClientNetwork");
    app.Use(async (context, next) =>
    {
      var request = context.Request;
      if (!request.Host.Host.Equals(Host, StringComparison.OrdinalIgnoreCase))
      {
        await next();
        return;
      }

      context.Response.Headers.CacheControl = "private, no-store";
      if (request.Path == "/" && (HttpMethods.IsGet(request.Method) || HttpMethods.IsHead(request.Method)))
      {
        await Results.Content(PublicLandingPage.Html, "text/html; charset=utf-8").ExecuteAsync(context);
        return;
      }
      if (request.Path == "/download" && HttpMethods.IsPost(request.Method))
      {
        await PublicLandingPage.DownloadAsync(context, settings, clients, cache);
        return;
      }

      var raitec = request.Path.StartsWithSegments(RaitecPath, out var suffix);
      var internalRoute = !raitec && request.Path.StartsWithSegments(InternalPath, out suffix);
      var channel = raitec ? UpdaterChannel.RaitecCustomer : UpdaterChannel.External;
      var baseUrl = internalRoute ? PublicBaseUrl + InternalPath : BaseUrl(channel);
      if (raitec || internalRoute) request.Path = "/opencode" + suffix;
      var address = context.Connection.RemoteIpAddress;
      if (address?.IsIPv4MappedToIPv6 == true) address = address.MapToIPv4();
      var inRaitecNetwork = address?.GetAddressBytes() is [10, 77, _, _];
      networkLog.LogDebug("Source in 10.77.0.0/16: {InRaitecNetwork}", inRaitecNetwork);
      var path = request.Path.Value?.TrimEnd('/') ?? "";
      var feedAsset = request.Path.StartsWithSegments("/opencode/feed", out var asset)
        && !string.IsNullOrEmpty(asset.Value)
        && System.Text.RegularExpressions.Regex.IsMatch(asset.Value, @"\A/[a-zA-Z0-9][a-zA-Z0-9._+ -]*\z")
        && !asset.Value.Contains("..", StringComparison.Ordinal);
      if ((!internalRoute && (!settings.Enabled)) || !HttpMethods.IsGet(request.Method) || (!Endpoints.Contains(path) && !feedAsset))
      {
        context.Response.StatusCode = StatusCodes.Status404NotFound;
        return;
      }

      var key = request.Headers[KeyHeader].ToString().Trim();
      UpdaterChannel? authorized = null;
      if (key.Length is > 0 and <= 1024 && !key.Any(char.IsWhiteSpace))
      {
        if (internalRoute)
          authorized = await context.RequestServices.GetRequiredService<UpdaterRolloutResolver>().ResolvePublicInternalAsync(key, context.RequestAborted);
        else if (await ResolveCustomerAsync(context, key, settings, clients, cache) is { } customer
          && customer.Channel == channel)
        {
          authorized = channel;
          if (customer.ManagedTeam is not null) context.Items[TeamKey] = customer.ManagedTeam;
        }
      }
      if (authorized is null)
      {
        if (path.Equals("/opencode/url", StringComparison.OrdinalIgnoreCase))
          await context.Response.WriteAsync($"{baseUrl}/feed", context.RequestAborted);
        else if (path.Equals("/opencode/version", StringComparison.OrdinalIgnoreCase) || path.Equals("/opencode/config", StringComparison.OrdinalIgnoreCase))
        {
          var version = request.Headers["X-OpenCode-Version"].ToString();
          if (!System.Text.RegularExpressions.Regex.IsMatch(version, @"\A\d+\.\d+\.\d+(?:[-+][\da-zA-Z.+-]+)?\z")) version = "0.0.0";
          context.Response.Headers["X-OpenCode-Delivery-Stopped"] = "true";
          if (path.Equals("/opencode/config", StringComparison.OrdinalIgnoreCase))
            await context.Response.WriteAsJsonAsync(new { version, url = $"{baseUrl}/feed", deliveryStopped = true }, context.RequestAborted);
          else await context.Response.WriteAsync(version, context.RequestAborted);
        }
        else context.Response.StatusCode = StatusCodes.Status401Unauthorized;
        return;
      }

      context.Items[ChannelKey] = authorized.Value;
      // The internal global stores may contain private endpoints or packages. External MCPs are managed per stage.
      if (authorized.Value.IsCustomer() && (path.Equals("/opencode/mcp-store.json", StringComparison.OrdinalIgnoreCase)
        || path.Equals("/opencode/plugin-store.json", StringComparison.OrdinalIgnoreCase)))
      {
        await context.Response.WriteAsJsonAsync(Array.Empty<object>(), context.RequestAborted);
        return;
      }
      await next();
    });
  }

  public static async Task<(UpdaterChannel Channel, string? ManagedTeam)?> ResolveCustomerAsync(
    HttpContext context, string key, ExternalDeliveryOptions settings, IHttpClientFactory clients, IMemoryCache cache)
  {
    if (!settings.Enabled || await ResolveTeamAsync(key, settings, clients, cache, context.RequestAborted) is not { } team)
      return null;
    var teams = context.RequestServices.GetRequiredService<ExternalTeams>();
    var assigned = await teams.AssignmentAsync(team, context.RequestAborted);
    var channel = UpdaterChannelInfo.TryParse(assigned ?? teams.LegacyChannel(team));
    return channel is { } customer && customer.IsCustomer() ? (customer, assigned is null ? null : team) : null;
  }

  static async Task<string?> ResolveTeamAsync(string key, ExternalDeliveryOptions settings, IHttpClientFactory clients, IMemoryCache cache, CancellationToken cancellationToken)
  {
    var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(key)));
    var cacheKey = ("external-litellm-team", hash);
    if (cache.TryGetValue(cacheKey, out string? cached)) return cached;
    var url = $"{settings.LiteLLM.BaseUrl.TrimEnd('/')}/{settings.LiteLLM.KeyInfoPath.TrimStart('/')}";
    if (!Uri.TryCreate(url, UriKind.Absolute, out var endpoint) || endpoint.Scheme is not ("https" or "http")) return null;

    using var message = new HttpRequestMessage(HttpMethod.Get, endpoint);
    message.Headers.Authorization = new AuthenticationHeaderValue("Bearer", key);
    try
    {
      using var response = await clients.CreateClient("external-litellm").SendAsync(message, cancellationToken);
      if (!response.IsSuccessStatusCode) return null;
      using var body = await JsonDocument.ParseAsync(await response.Content.ReadAsStreamAsync(cancellationToken), cancellationToken: cancellationToken);
      if (body.RootElement.ValueKind != JsonValueKind.Object || !body.RootElement.TryGetProperty("info", out var info)
        || info.ValueKind != JsonValueKind.Object) return null;
      if (info.TryGetProperty("blocked", out var blocked) && blocked.ValueKind == JsonValueKind.True) return null;
      var team = info.TryGetProperty("team_id", out var value) && value.ValueKind == JsonValueKind.String
        ? value.GetString() : null;
      if (string.IsNullOrWhiteSpace(team) || team.Length > 256) return null;
      cache.Set(cacheKey, team, TimeSpan.FromMinutes(2));
      return team;
    }
    catch (Exception error) when (error is HttpRequestException or JsonException || error is OperationCanceledException && !cancellationToken.IsCancellationRequested)
    {
      return null;
    }
  }
}
