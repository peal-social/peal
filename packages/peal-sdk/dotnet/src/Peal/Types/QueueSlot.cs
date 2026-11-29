using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A time of the queue's week: a weekday and a wall-clock time.
/// </summary>
[Serializable]
public record QueueSlot : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The slot's day.
    /// </summary>
    [JsonPropertyName("day")]
    public required Weekday Day { get; set; }

    /// <summary>
    /// The slot's time of day, on the clock of the queue's time zone. A time daylight saving skips moves to the moment the clocks jump, and a time it repeats happens once.
    /// </summary>
    [JsonPropertyName("time")]
    public required string Time { get; set; }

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
