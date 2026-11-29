using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Media_;

[Serializable]
public record GetSlideshowsRequest
{
    /// <summary>
    /// The job's id, as `media.slideshows.list` answers it.
    /// </summary>
    [JsonIgnore]
    public required string SlideshowId { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
