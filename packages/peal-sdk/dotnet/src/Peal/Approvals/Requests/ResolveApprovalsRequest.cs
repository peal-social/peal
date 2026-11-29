using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record ResolveApprovalsRequest
{
    /// <summary>
    /// The id of the post.
    /// </summary>
    [JsonIgnore]
    public required string PostId { get; set; }

    /// <summary>
    /// The id of the comment that started the thread.
    /// </summary>
    [JsonIgnore]
    public required string CommentId { get; set; }

    /// <summary>
    /// `true` resolves the thread, `false` reopens it.
    /// </summary>
    [JsonPropertyName("resolved")]
    public required bool Resolved { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
