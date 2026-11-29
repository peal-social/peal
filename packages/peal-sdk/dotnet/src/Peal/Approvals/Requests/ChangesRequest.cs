using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record ChangesRequest
{
    /// <summary>
    /// The id of the post.
    /// </summary>
    [JsonIgnore]
    public required string PostId { get; set; }

    /// <summary>
    /// The `id` of the pending approval, as the review you read gave it.
    /// </summary>
    [JsonPropertyName("approvalId")]
    public required string ApprovalId { get; set; }

    /// <summary>
    /// The `subjectHash` of the pending approval, as the review you read gave it, 128 characters at most. When the post was asked for again or changed since, nothing is decided (ApprovalChanged): read it again.
    /// </summary>
    [JsonPropertyName("subjectHash")]
    public required string SubjectHash { get; set; }

    /// <summary>
    /// What to change, kept as a comment on the post: plain text, 1 to 2000 characters, without NUL characters.
    /// </summary>
    [JsonPropertyName("comment")]
    public required string Comment { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
