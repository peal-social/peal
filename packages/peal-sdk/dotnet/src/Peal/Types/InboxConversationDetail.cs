using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A conversation whole: a page of its messages, those sent from Peal, what its channel can do, and whether the account may answer.
/// </summary>
[Serializable]
public record InboxConversationDetail : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// What the conversation's channel can do with its messages.
    /// </summary>
    [JsonPropertyName("abilities")]
    public required InboxMessageAbilities Abilities { get; set; }

    /// <summary>
    /// The conversation.
    /// </summary>
    [JsonPropertyName("conversation")]
    public required InboxConversation Conversation { get; set; }

    /// <summary>
    /// A page of its messages as the platform gave them, oldest first: the latest, or those before `cursor`.
    /// </summary>
    [JsonPropertyName("messages")]
    public IEnumerable<InboxDirectMessage> Messages { get; set; } = new List<InboxDirectMessage>();

    /// <summary>
    /// Pass it as `cursor` for the page of older messages. Null on the oldest.
    /// </summary>
    [JsonPropertyName("nextCursor")]
    public string? NextCursor { get; set; }

    /// <summary>
    /// The channel's platform. Null once the channel was disconnected.
    /// </summary>
    [JsonPropertyName("platform")]
    public Platform? Platform { get; set; }

    /// <summary>
    /// The messages sent from Peal, oldest first.
    /// </summary>
    [JsonPropertyName("sent")]
    public IEnumerable<InboxOutgoingMessage> Sent { get; set; } = new List<InboxOutgoingMessage>();

    /// <summary>
    /// Whether the account may answer, and until when.
    /// </summary>
    [JsonPropertyName("window")]
    public required InboxReplyWindow Window { get; set; }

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
