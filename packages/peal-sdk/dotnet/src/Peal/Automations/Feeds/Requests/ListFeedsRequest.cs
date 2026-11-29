using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Automations;

[Serializable]
public record ListFeedsRequest
{
    /// <summary>
    /// Where the page starts: the `nextCursor` of the page before. The first page when left out.
    /// </summary>
    [JsonIgnore]
    public string? Cursor { get; set; }

    /// <summary>
    /// How many feeds to answer, from 1 to 100. 50 when left out.
    /// </summary>
    [JsonIgnore]
    public string? Limit { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
