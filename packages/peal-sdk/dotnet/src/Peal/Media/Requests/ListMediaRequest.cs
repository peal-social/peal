using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record ListMediaRequest
{
    /// <summary>
    /// The `nextCursor` of the previous page, for the next one. Left out, the first page.
    /// </summary>
    [JsonIgnore]
    public string? Cursor { get; set; }

    /// <summary>
    /// Only media of this kind. Left out, every kind.
    /// </summary>
    [JsonIgnore]
    public MediaKind? Kind { get; set; }

    /// <summary>
    /// How many media to answer, from 1 to 100. 30 when left out.
    /// </summary>
    [JsonIgnore]
    public string? Limit { get; set; }

    /// <summary>
    /// Only media whose file name or description holds this text, whatever its case: 1 to 100 characters. A file added before Peal kept names is found by its description only.
    /// </summary>
    [JsonIgnore]
    public string? Q { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
