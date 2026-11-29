using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A comment on a post. A comment without a `parentId` starts a thread, and the others answer it. `text` is plain text: show it as text, never as markup.
/// </summary>
[Serializable]
public record ReviewComment : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// What the thread is about. Set on a comment that starts a thread about one channel or some words; null on the others.
    /// </summary>
    [JsonPropertyName("anchor")]
    public CommentAnchor? Anchor { get; set; }

    /// <summary>
    /// Who wrote the comment.
    /// </summary>
    [JsonPropertyName("author")]
    public required Reviewer Author { get; set; }

    /// <summary>
    /// When the comment was written, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("createdAt")]
    public required DateTime CreatedAt { get; set; }

    /// <summary>
    /// The comment's id.
    /// </summary>
    [JsonPropertyName("id")]
    public required string Id { get; set; }

    /// <summary>
    /// The id of the comment that started the thread this one answers. Null on a comment that starts a thread.
    /// </summary>
    [JsonPropertyName("parentId")]
    public string? ParentId { get; set; }

    /// <summary>
    /// The id of the post the comment is on.
    /// </summary>
    [JsonPropertyName("postId")]
    public required string PostId { get; set; }

    /// <summary>
    /// Who resolved the thread, and when. Set on the comment that started a thread once the thread is resolved; null otherwise.
    /// </summary>
    [JsonPropertyName("resolved")]
    public ReviewCommentResolved? Resolved { get; set; }

    /// <summary>
    /// The comment, in plain text.
    /// </summary>
    [JsonPropertyName("text")]
    public required string Text { get; set; }

    [JsonIgnore]
    public ReadOnlyAdditionalProperties AdditionalProperties { get; private set; } = new();

    void IJsonOnDeserialized.OnDeserialized() =>
        AdditionalProperties.CopyFromExtensionData(_extensionData);

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
