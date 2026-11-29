using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Media_;

[Serializable]
public record GetVideosRequest
{
    /// <summary>
    /// The video job's id, as creating it or `media.videos.list` answers it.
    /// </summary>
    [JsonIgnore]
    public required string GenerationId { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
