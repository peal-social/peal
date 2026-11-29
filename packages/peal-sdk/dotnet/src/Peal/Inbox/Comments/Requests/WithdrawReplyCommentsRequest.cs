using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Inbox;

[Serializable]
public record WithdrawReplyCommentsRequest
{
    /// <summary>
    /// The id of the reply, as a thread's `replies` lists it.
    /// </summary>
    [JsonIgnore]
    public required string ReplyId { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
