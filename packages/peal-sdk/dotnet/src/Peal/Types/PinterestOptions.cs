using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// How a post goes out on a Pinterest account, as a Pin: its description is the post's text, and its alt text the first file's. Scheduling needs `boardId`.
/// </summary>
[Serializable]
public record PinterestOptions : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The id of the board the Pin is saved to, as the `pinterestBoards` lookup answers it: digits. Needed to schedule.
    /// </summary>
    [JsonPropertyName("boardId")]
    public string? BoardId { get; set; }

    /// <summary>
    /// The id of a section of that board, as the `pinterestBoardSections` lookup answers it.
    /// </summary>
    [JsonPropertyName("boardSectionId")]
    public string? BoardSectionId { get; set; }

    /// <summary>
    /// The second of a video its cover is taken at. 0, the first frame, when left out; the last frame when the video is shorter.
    /// </summary>
    [JsonPropertyName("coverSecond")]
    public int? CoverSecond { get; set; }

    /// <summary>
    /// The colour Pinterest shows while the image loads, as "#6E7874".
    /// </summary>
    [JsonPropertyName("dominantColor")]
    public string? DominantColor { get; set; }

    /// <summary>
    /// Where people land when they click the Pin: an http or https address of 2048 characters at most.
    /// </summary>
    [JsonPropertyName("link")]
    public string? Link { get; set; }

    /// <summary>
    /// The Pin's title, 100 characters at most.
    /// </summary>
    [JsonPropertyName("title")]
    public string? Title { get; set; }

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
