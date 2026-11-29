using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record ListBoostsAdsRequest
{
    /// <summary>
    /// The `nextCursor` of the page before, for the next page.
    /// </summary>
    [JsonIgnore]
    public string? Cursor { get; set; }

    /// <summary>
    /// Only the boosts of this post: its id.
    /// </summary>
    [JsonIgnore]
    public string? PostId { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
