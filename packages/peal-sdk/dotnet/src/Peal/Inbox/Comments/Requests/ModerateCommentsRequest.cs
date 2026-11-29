using global::System.Text.Json.Serialization;
using Peal;
using Peal.Core;

namespace Peal.Inbox;

[Serializable]
public record ModerateCommentsRequest
{
    /// <summary>
    /// The id of the comment, as a thread's `comments` lists it.
    /// </summary>
    [JsonIgnore]
    public required string CommentId { get; set; }

    /// <summary>
    /// What to ask of the channel's account.
    /// </summary>
    [JsonPropertyName("action")]
    public required InboxModerationAction Action { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
