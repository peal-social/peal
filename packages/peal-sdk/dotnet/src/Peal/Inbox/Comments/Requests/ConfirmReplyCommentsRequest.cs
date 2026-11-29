using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Inbox;

[Serializable]
public record ConfirmReplyCommentsRequest
{
    /// <summary>
    /// The id of the reply, as a thread's `replies` lists it.
    /// </summary>
    [JsonIgnore]
    public required string ReplyId { get; set; }

    /// <summary>
    /// `true` when the reply is on the platform; `false` when it never went out.
    /// </summary>
    [JsonPropertyName("sent")]
    public required bool Sent { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
