using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record PostTags
{
    /// <summary>
    /// The post's id, as `posts.list` answers it.
    /// </summary>
    [JsonIgnore]
    public required string PostId { get; set; }

    /// <summary>
    /// The ids of the workspace's tags to file it under, 10 at most, each once. An empty list takes them all off.
    /// </summary>
    [JsonPropertyName("tagIds")]
    public IEnumerable<string> TagIds { get; set; } = new List<string>();

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
