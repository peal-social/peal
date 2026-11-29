using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record PostPerformanceAdsRequest
{
    /// <summary>
    /// The published post's id.
    /// </summary>
    [JsonIgnore]
    public required string PostId { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
