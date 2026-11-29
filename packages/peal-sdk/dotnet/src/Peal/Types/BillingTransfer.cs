using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// An offer to hand a workspace to another payer, not yet taken.
/// </summary>
[Serializable]
public record BillingTransfer : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// When the offer lapses, 7 days after it was made, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("expiresAt")]
    public required DateTime ExpiresAt { get; set; }

    /// <summary>
    /// When the offer was made, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("offeredAt")]
    public required DateTime OfferedAt { get; set; }

    /// <summary>
    /// The user id of the payer who made the offer.
    /// </summary>
    [JsonPropertyName("offeredBy")]
    public required string OfferedBy { get; set; }

    /// <summary>
    /// The user id of the other owner of the workspace, who becomes its payer by accepting.
    /// </summary>
    [JsonPropertyName("toUserId")]
    public required string ToUserId { get; set; }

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
