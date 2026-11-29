using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record SuggestionRequest
{
    /// <summary>
    /// What the assistant does with the text.
    /// </summary>
    [JsonPropertyName("action")]
    public required AssistantAction Action { get; set; }

    /// <summary>
    /// The post's text, as plain text, or for `write` the post's subject. At most the status's `maxTextLength` characters (AssistantInputRejected otherwise).
    /// </summary>
    [JsonPropertyName("text")]
    public required string Text { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
