using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// How a post goes out on a Facebook Page: its text is the post's text, except on a story, which is sent without it. Scheduling needs none of them; `format` makes it a `story` or a `reel`; `videoTitle` is for a post of a video or a reel.
/// </summary>
[Serializable]
public record FacebookOptions : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// `story`: one image or video, shown for 24 hours, sent without the post's text. `reel`: one vertical video. A feed post when left out or `feed`.
    /// </summary>
    [JsonPropertyName("format")]
    public FacebookFormat? Format { get; set; }

    /// <summary>
    /// A video's title, on one line, 255 characters at most: for a post of a video or a reel only.
    /// </summary>
    [JsonPropertyName("videoTitle")]
    public string? VideoTitle { get; set; }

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
