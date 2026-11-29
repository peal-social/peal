using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record LivePostEdit
{
    /// <summary>
    /// The post's id, as `posts.list` answers it.
    /// </summary>
    [JsonIgnore]
    public required string PostId { get; set; }

    /// <summary>
    /// The id of the post's target on one channel, from the post's `targets`.
    /// </summary>
    [JsonIgnore]
    public required string TargetId { get; set; }

    /// <summary>
    /// How many seconds to wait for the outcome before answering, from 0 to 60. Left out, it answers at once.
    /// </summary>
    [JsonIgnore]
    public string? Wait { get; set; }

    /// <summary>
    /// The place of the part to edit, from 0 (the post itself). Left out, 0.
    /// </summary>
    [JsonPropertyName("part")]
    public int? Part { get; set; }

    /// <summary>
    /// The part's new text on that channel, never empty, 65536 characters at most. It is checked as the channel's text is when a post is scheduled.
    /// </summary>
    [JsonPropertyName("text")]
    public required string Text { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
