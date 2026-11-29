using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Inbox;

[Serializable]
public record ConfirmPrivateReplyMessagesRequest
{
    /// <summary>
    /// The id of the private reply.
    /// </summary>
    [JsonIgnore]
    public required string PrivateReplyId { get; set; }

    /// <summary>
    /// `true` when the private reply reached the person; `false` when it did not.
    /// </summary>
    [JsonPropertyName("went")]
    public required bool Went { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
