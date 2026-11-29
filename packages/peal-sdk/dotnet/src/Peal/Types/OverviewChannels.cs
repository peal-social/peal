using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A workspace's channels, those to reconnect, and those turned off, counted.
/// </summary>
[Serializable]
public record OverviewChannels : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// How many channels the workspace has connected.
    /// </summary>
    [JsonPropertyName("connected")]
    public required int Connected { get; set; }

    /// <summary>
    /// How many of them are turned off.
    /// </summary>
    [JsonPropertyName("off")]
    public required int Off { get; set; }

    /// <summary>
    /// How many of them must be reconnected.
    /// </summary>
    [JsonPropertyName("toReconnect")]
    public required int ToReconnect { get; set; }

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
