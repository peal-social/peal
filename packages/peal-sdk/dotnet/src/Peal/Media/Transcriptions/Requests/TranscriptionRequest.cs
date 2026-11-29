using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Media_;

[Serializable]
public record TranscriptionRequest
{
    /// <summary>
    /// The id of the audio or video file to transcribe, as `media.list` answers it.
    /// </summary>
    [JsonIgnore]
    public required string MediaId { get; set; }

    /// <summary>
    /// Whether to save the transcript as the file's description, when it fits one (`descriptionSaved` says whether it did).
    /// </summary>
    [JsonPropertyName("saveAsDescription")]
    public bool? SaveAsDescription { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
