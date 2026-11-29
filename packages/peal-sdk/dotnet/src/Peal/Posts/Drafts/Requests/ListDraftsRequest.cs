using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Posts;

[Serializable]
public record ListDraftsRequest
{
    /// <summary>
    /// Where the page starts: the `nextCursor` of the page before. Left out, the first page.
    /// </summary>
    [JsonIgnore]
    public string? Cursor { get; set; }

    /// <summary>
    /// How many drafts to answer, from 1 to 50. 20 when left out.
    /// </summary>
    [JsonIgnore]
    public string? Limit { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
