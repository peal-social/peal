using global::System.Text.Json.Serialization;
using Peal;
using Peal.Core;

namespace Peal.Media_;

[Serializable]
public record VideoGenerationRequest
{
    /// <summary>
    /// The video's shape, among those the chosen provider makes (the `aspects` of its `video` offer).
    /// </summary>
    [JsonPropertyName("aspect")]
    public required ImageAspect Aspect { get; set; }

    /// <summary>
    /// How long the video lasts, in whole seconds, from 1 to 60 and within what the chosen provider takes (the `durations` of its `video` offer). Left out, the provider picks.
    /// </summary>
    [JsonPropertyName("durationSeconds")]
    public int? DurationSeconds { get; set; }

    /// <summary>
    /// The id of a ready image of the media library to start the video from, for a provider that takes one (`imageInput` in its `video` offer).
    /// </summary>
    [JsonPropertyName("imageMediaId")]
    public string? ImageMediaId { get; set; }

    /// <summary>
    /// What the video should show, as plain text, sent to the provider as it is: 1 to 1000 characters (AssistantInputRejected otherwise).
    /// </summary>
    [JsonPropertyName("prompt")]
    public required string Prompt { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
