using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// How many channels match the `platform` and `q` asked for, by status, whatever `status` asked for.
/// </summary>
[Serializable]
public record ChannelPageCounts : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// How many matching channels are `active`.
    /// </summary>
    [JsonPropertyName("active")]
    public required int Active { get; set; }

    /// <summary>
    /// How many matching channels are `disabled`.
    /// </summary>
    [JsonPropertyName("disabled")]
    public required int Disabled { get; set; }

    /// <summary>
    /// How many matching channels are `refreshNeeded`.
    /// </summary>
    [JsonPropertyName("refreshNeeded")]
    public required int RefreshNeeded { get; set; }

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
