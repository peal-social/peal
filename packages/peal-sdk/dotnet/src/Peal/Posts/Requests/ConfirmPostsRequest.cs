using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record ConfirmPostsRequest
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

    [JsonIgnore]
    public required TargetConfirmation Body { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
