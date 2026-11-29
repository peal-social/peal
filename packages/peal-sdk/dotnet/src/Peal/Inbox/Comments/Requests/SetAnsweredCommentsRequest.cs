using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Inbox;

[Serializable]
public record SetAnsweredCommentsRequest
{
    /// <summary>
    /// The id of the comment, as a thread's `comments` lists it.
    /// </summary>
    [JsonIgnore]
    public required string CommentId { get; set; }

    /// <summary>
    /// `true` says the comment needs no answer; `false` says it waits for one again.
    /// </summary>
    [JsonPropertyName("answered")]
    public required bool Answered { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
