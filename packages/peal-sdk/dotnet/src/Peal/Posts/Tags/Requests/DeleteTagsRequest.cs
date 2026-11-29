using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Posts;

[Serializable]
public record DeleteTagsRequest
{
    /// <summary>
    /// The id of the tag.
    /// </summary>
    [JsonIgnore]
    public required string TagId { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
