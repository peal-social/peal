using global::System.Text.Json.Serialization;
using Peal;
using Peal.Core;

namespace Peal.Media_;

[Serializable]
public record ListSlideshowsRequest
{
    /// <summary>
    /// Only the jobs in this status.
    /// </summary>
    [JsonIgnore]
    public SlideshowStatus? Status { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
