using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What a reshuffle of a queue did.
/// </summary>
[Serializable]
public record QueueReshuffle : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// How many posts it moved onto their slots.
    /// </summary>
    [JsonPropertyName("moved")]
    public required int Moved { get; set; }

    /// <summary>
    /// How many posts it had not placed when it stopped.
    /// </summary>
    [JsonPropertyName("remaining")]
    public required int Remaining { get; set; }

    /// <summary>
    /// Why it stopped before placing every post. Null when it went through.
    /// </summary>
    [JsonPropertyName("stoppedBy")]
    public ReshuffleStop? StoppedBy { get; set; }

    /// <summary>
    /// How many posts it left where they were: already on their slots, not the caller's to move, or changed by someone else while it ran.
    /// </summary>
    [JsonPropertyName("unchanged")]
    public required int Unchanged { get; set; }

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
