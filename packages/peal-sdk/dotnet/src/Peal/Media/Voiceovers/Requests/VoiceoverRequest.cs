using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Media_;

[Serializable]
public record VoiceoverRequest
{
    /// <summary>
    /// What is said, as plain text, sent to the provider as it is: 1 to 4000 characters (AssistantInputRejected otherwise).
    /// </summary>
    [JsonPropertyName("text")]
    public required string Text { get; set; }

    /// <summary>
    /// The voice that speaks, as the provider names it: one its `speech` offer suggests, or another it knows. One line, 200 characters at most. Left out, the provider's default voice.
    /// </summary>
    [JsonPropertyName("voice")]
    public string? Voice { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
