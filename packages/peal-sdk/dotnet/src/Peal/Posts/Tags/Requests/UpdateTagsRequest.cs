using global::System.Text.Json.Serialization;
using Peal;
using Peal.Core;

namespace Peal.Posts;

[Serializable]
public record UpdateTagsRequest
{
    /// <summary>
    /// The id of the tag.
    /// </summary>
    [JsonIgnore]
    public required string TagId { get; set; }

    [JsonIgnore]
    public required TagDetails Body { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
