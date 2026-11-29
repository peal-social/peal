using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The rich-text editor's document: blocks of paragraphs, headings, lists, quotes, rules, code and images.
/// </summary>
[Serializable]
public record ArticleBody : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The document's blocks, each with a `type`: `paragraph` and `heading` (`attrs.level` 2, 3 or 4) of inline `text` (with `marks`: `bold`, `italic`, `strike`, `code`, and `link` with `attrs.href` on http, https or mailto) and `hardBreak`; `bulletList` and `orderedList` (`attrs.start`) of `listItem`s; `blockquote`; `horizontalRule`; `codeBlock` of plain text; `image` with `attrs.mediaId`, a file of the workspace's library, and `attrs.alt`. Anything else is refused (ArticleRejected `bodyInvalid`).
    /// </summary>
    [JsonPropertyName("content")]
    public IEnumerable<object> Content { get; set; } = new List<object>();

    /// <summary>
    /// Always `doc`.
    /// </summary>
    [JsonPropertyName("type")]
    public required ArticleBodyType Type { get; set; }

    [JsonIgnore]
    public ReadOnlyAdditionalProperties AdditionalProperties { get; private set; } = new();

    void IJsonOnDeserialized.OnDeserialized() =>
        AdditionalProperties.CopyFromExtensionData(_extensionData);

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
