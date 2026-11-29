using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What Peal reads of the posts and the account there.
/// </summary>
[Serializable]
public record PlatformCapabilitiesAnalytics : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The numbers of the account Peal reads day by day. Empty where it reads none; a number left out is one the platform does not give.
    /// </summary>
    [JsonPropertyName("accountNumbers")]
    public IEnumerable<PlatformCapabilitiesAnalyticsAccountNumbersItem> AccountNumbers { get; set; } =
        new List<PlatformCapabilitiesAnalyticsAccountNumbersItem>();

    /// <summary>
    /// Whether Peal reads the counts of each post published there: for a platform, on any of its channels; for a channel, on that one (a LinkedIn company page, not a profile).
    /// </summary>
    [JsonPropertyName("perPost")]
    public required bool PerPost { get; set; }

    /// <summary>
    /// The counts Peal reads of each post there. Empty where it reads none; a count left out is one the platform does not give.
    /// </summary>
    [JsonPropertyName("postCounts")]
    public IEnumerable<PlatformCapabilitiesAnalyticsPostCountsItem> PostCounts { get; set; } =
        new List<PlatformCapabilitiesAnalyticsPostCountsItem>();

    [JsonIgnore]
    public ReadOnlyAdditionalProperties AdditionalProperties { get; private set; } = new();

    void IJsonOnDeserialized.OnDeserialized() =>
        AdditionalProperties.CopyFromExtensionData(_extensionData);

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
