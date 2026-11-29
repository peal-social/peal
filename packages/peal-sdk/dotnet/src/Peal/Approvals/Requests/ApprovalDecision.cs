using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record ApprovalDecision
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

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
