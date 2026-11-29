using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// Something a workspace holds more of than its plan allows: `used` of `limit`, where the plan allows `allowed`.
/// </summary>
[Serializable]
public record Excess : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// How much of it the plan allows.
    /// </summary>
    [JsonPropertyName("allowed")]
    public required long Allowed { get; set; }

    /// <summary>
    /// The limit.
    /// </summary>
    [JsonPropertyName("limit")]
    public required HeldLimit Limit { get; set; }

    /// <summary>
    /// How much of it the workspace holds.
    /// </summary>
    [JsonPropertyName("used")]
    public required long Used { get; set; }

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
