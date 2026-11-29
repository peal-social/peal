using global::System.Text.Json.Serialization;
using Peal;
using Peal.Core;

namespace Peal.Media_;

[Serializable]
public record SlideshowRequest
{
    /// <summary>
    /// The video's aspect.
    /// </summary>
    [JsonPropertyName("aspect")]
    public required ImageAspect Aspect { get; set; }

    /// <summary>
    /// How long each slide shows, in whole seconds, from 2 to 10. Left out, the voice-over's length shared between the slides when there is one, else 4.
    /// </summary>
    [JsonPropertyName("secondsPerSlide")]
    public int? SecondsPerSlide { get; set; }

    /// <summary>
    /// The slides, in the order they show, 2 to 10.
    /// </summary>
    [JsonPropertyName("slides")]
    public IEnumerable<Slide> Slides { get; set; } = new List<Slide>();

    /// <summary>
    /// How each slide gives way to the next. Left out, `fade`.
    /// </summary>
    [JsonPropertyName("transition")]
    public SlideTransition? Transition { get; set; }

    /// <summary>
    /// The id of a ready audio file of the workspace's library that plays from the first slide, cut at the last one's end. Left out, none.
    /// </summary>
    [JsonPropertyName("voiceoverMediaId")]
    public string? VoiceoverMediaId { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
