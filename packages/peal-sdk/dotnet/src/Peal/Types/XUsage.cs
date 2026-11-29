using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A workspace's use of X's API on a server that bills, which X bills per call and Peal passes through at X's published rates (the rate card's `x.rates`), within the billing account's `x` ceiling: publishing to an X channel always counts, reading its counts only when `reads` is on.
/// </summary>
[Serializable]
public record XUsage : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Whether the workspace reads its X channels' counts, which X bills.
    /// </summary>
    [JsonPropertyName("reads")]
    public required bool Reads { get; set; }

    /// <summary>
    /// When `reads` last changed, in UTC (ISO 8601). Null when it never did, so it is off.
    /// </summary>
    [JsonPropertyName("setAt")]
    public DateTime? SetAt { get; set; }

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
