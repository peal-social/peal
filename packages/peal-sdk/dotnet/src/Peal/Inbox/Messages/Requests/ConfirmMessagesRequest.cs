using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Inbox;

[Serializable]
public record ConfirmMessagesRequest
{
    /// <summary>
    /// The id of the message sent from Peal, as a conversation's `sent` lists it.
    /// </summary>
    [JsonIgnore]
    public required string MessageId { get; set; }

    /// <summary>
    /// `true` when the message is on the platform; `false` when it never went out.
    /// </summary>
    [JsonPropertyName("sent")]
    public required bool Sent { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
