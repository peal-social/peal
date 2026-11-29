using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Workspace;

[Serializable]
public record ListActivityRequest
{
    /// <summary>
    /// Only what one member (their user id) or one API key (its id) asked for.
    /// </summary>
    [JsonIgnore]
    public string? Actor { get; set; }

    /// <summary>
    /// The `nextCursor` of the page before, for the next page. The first page when left out.
    /// </summary>
    [JsonIgnore]
    public string? Cursor { get; set; }

    /// <summary>
    /// How many events to answer, from 1 to 100. 30 when left out.
    /// </summary>
    [JsonIgnore]
    public string? Limit { get; set; }

    /// <summary>
    /// Only the events of this operation, as `operation` names it (`posts.schedule`).
    /// </summary>
    [JsonIgnore]
    public string? Operation { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
