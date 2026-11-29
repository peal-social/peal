using global::System.Text.Json.Serialization;
using Peal;
using Peal.Core;

namespace Peal.Media_;

[Serializable]
public record ImageRequest
{
    /// <summary>
    /// The image's shape.
    /// </summary>
    [JsonPropertyName("aspect")]
    public required ImageAspect Aspect { get; set; }

    /// <summary>
    /// What the image should show, as plain text, sent to the image provider as it is: 1 to 1000 characters, the status's `images.maxPromptLength` (AssistantInputRejected otherwise).
    /// </summary>
    [JsonPropertyName("prompt")]
    public required string Prompt { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
