using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Inbox;

[Serializable]
public record GetPrivateReplyMessagesRequest
{
    /// <summary>
    /// The id of the private reply.
    /// </summary>
    [JsonIgnore]
    public required string PrivateReplyId { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
