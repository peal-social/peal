using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A queue's coming slots, and the slot a post added now would take. It is advice: the slot is decided when a post is added.
/// </summary>
[Serializable]
public record QueuePreview : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The slot a post added now would take, in UTC (ISO 8601), which may come after `slots`. Null when there is none, and `noRoom` says why.
    /// </summary>
    [JsonPropertyName("nextFree")]
    public DateTime? NextFree { get; set; }

    /// <summary>
    /// Why no slot is free: the queue has no slot (`noSlots`), or every slot of the coming year is taken (`full`). Null when one is.
    /// </summary>
    [JsonPropertyName("noRoom")]
    public QueueNoRoom? NoRoom { get; set; }

    /// <summary>
    /// The queue's next slots after now, in order.
    /// </summary>
    [JsonPropertyName("slots")]
    public IEnumerable<PreviewSlot> Slots { get; set; } = new List<PreviewSlot>();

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
