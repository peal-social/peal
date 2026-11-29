using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// An ad of an ad account as last read from its network, with what it did over the report's days.
/// </summary>
[Serializable]
public record Ad : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The id at the network of the ad set the ad is in.
    /// </summary>
    [JsonPropertyName("adSetExternalId")]
    public required string AdSetExternalId { get; set; }

    /// <summary>
    /// The id at the network of the ad's campaign.
    /// </summary>
    [JsonPropertyName("campaignExternalId")]
    public required string CampaignExternalId { get; set; }

    /// <summary>
    /// The ad's id at its network.
    /// </summary>
    [JsonPropertyName("externalId")]
    public required string ExternalId { get; set; }

    /// <summary>
    /// The ad's name at its network.
    /// </summary>
    [JsonPropertyName("name")]
    public required string Name { get; set; }

    /// <summary>
    /// The id of the workspace's own post the ad promotes; null when it promotes something else.
    /// </summary>
    [JsonPropertyName("postId")]
    public string? PostId { get; set; }

    /// <summary>
    /// The ad's status, as its network writes it.
    /// </summary>
    [JsonPropertyName("rawStatus")]
    public required string RawStatus { get; set; }

    /// <summary>
    /// Whether the ad runs, in Peal's words.
    /// </summary>
    [JsonPropertyName("status")]
    public required AdObjectStatus Status { get; set; }

    /// <summary>
    /// What the ad did over the report's days.
    /// </summary>
    [JsonPropertyName("totals")]
    public required PaidTotals Totals { get; set; }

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
