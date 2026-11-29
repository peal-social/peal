using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The queue `queueId` has no slot for the post: it has no slot at all (`noSlots`), or every slot of the year to come is taken (`full`). Add slots to the queue, or choose a time. Nothing was made or moved.
/// </summary>
[Serializable]
public record QueueHasNoRoomEncoded : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The kind of object, always `QueueHasNoRoom`.
    /// </summary>
    [JsonPropertyName("_tag")]
    public required QueueHasNoRoomEncodedTag Tag { get; set; }

    /// <summary>
    /// The error's stable name for programs, in snake case (`post_not_found`). It never changes once published; `_tag` names the same error for clients generated from this contract.
    /// </summary>
    [JsonPropertyName("code")]
    public string? Code { get; set; }

    /// <summary>
    /// One or two sentences in English for the person reading a log or a terminal. The wording may change, so never parse it.
    /// </summary>
    [JsonPropertyName("message")]
    public string? Message { get; set; }

    /// <summary>
    /// The id of the request, as its `X-Request-Id` header gives it. Quote it when asking for help.
    /// </summary>
    [JsonPropertyName("requestId")]
    public string? RequestId { get; set; }

    /// <summary>
    /// The id of the queue with no free slot.
    /// </summary>
    [JsonPropertyName("queueId")]
    public required string QueueId { get; set; }

    /// <summary>
    /// Why the queue has no slot to give.
    /// </summary>
    [JsonPropertyName("reason")]
    public required QueueNoRoom Reason { get; set; }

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
