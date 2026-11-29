using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The words of a post's text a comment is about. Positions count UTF-16 code units from the start of the text, from 0.
/// </summary>
[Serializable]
public record CommentSelection : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Where the words are in the text the post has on the channel now. Null once the text no longer holds them: the comment then keeps the quote alone.
    /// </summary>
    [JsonPropertyName("located")]
    public CommentSelectionLocated? Located { get; set; }

    /// <summary>
    /// The words, as they were when the comment was written.
    /// </summary>
    [JsonPropertyName("quote")]
    public required string Quote { get; set; }

    /// <summary>
    /// Where the words started when the comment was written.
    /// </summary>
    [JsonPropertyName("start")]
    public required int Start { get; set; }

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
