using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record UnpublishTargetPostsRequest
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

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
