using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record NewComment
{
    /// <summary>
    /// The id of the post.
    /// </summary>
    [JsonIgnore]
    public required string PostId { get; set; }

    /// <summary>
    /// What the new thread is about: the post on one channel, or some words of its text there. Leave it out for a comment on the whole post, and for an answer.
    /// </summary>
    [JsonPropertyName("anchor")]
    public NewCommentAnchor? Anchor { get; set; }

    /// <summary>
    /// The id of the comment that started the thread this one answers. Leave it out to start a thread.
    /// </summary>
    [JsonPropertyName("parentId")]
    public string? ParentId { get; set; }

    /// <summary>
    /// The comment, in plain text: 1 to 2000 characters, without NUL characters.
    /// </summary>
    [JsonPropertyName("text")]
    public required string Text { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
