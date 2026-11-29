using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A post's review: its comments, oldest first, its approvals, newest first, and the post as each of its channels will receive it now, which is what the pending approval is for. Decide on what this answer shows, with the `id` and `subjectHash` of its pending approval.
/// </summary>
[Serializable]
public record PostReview : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The approvals asked for the post and what was decided, newest first.
    /// </summary>
    [JsonPropertyName("approvals")]
    public IEnumerable<ApprovalRequest> Approvals { get; set; } = new List<ApprovalRequest>();

    /// <summary>
    /// The post as each of its channels will receive it now.
    /// </summary>
    [JsonPropertyName("channels")]
    public IEnumerable<ReviewedChannel> Channels { get; set; } = new List<ReviewedChannel>();

    /// <summary>
    /// The post's comments, oldest first.
    /// </summary>
    [JsonPropertyName("comments")]
    public IEnumerable<ReviewComment> Comments { get; set; } = new List<ReviewComment>();

    /// <summary>
    /// The files the post shows, in order.
    /// </summary>
    [JsonPropertyName("media")]
    public IEnumerable<ReviewedMedia> Media { get; set; } = new List<ReviewedMedia>();

    /// <summary>
    /// The poll the post asks with its first part. An approval covers it. Left out on a post without one.
    /// </summary>
    [JsonPropertyName("poll")]
    public Poll? Poll { get; set; }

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
