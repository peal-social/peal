using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record ContentViolationSideSumTooLarge : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The id of the channel it is about.
    /// </summary>
    [JsonPropertyName("channelId")]
    public required string ChannelId { get; set; }

    /// <summary>
    /// The place of the part it is about, from 1 for the first part after the post's own. Left out for the post's first part, and for what is said of the whole post on the channel.
    /// </summary>
    [JsonPropertyName("part")]
    public int? Part { get; set; }

    /// <summary>
    /// The channel's platform.
    /// </summary>
    [JsonPropertyName("platform")]
    public required Platform Platform { get; set; }

    /// <summary>
    /// The id of the image or video it is about.
    /// </summary>
    [JsonPropertyName("mediaId")]
    public required string MediaId { get; set; }

    /// <summary>
    /// The file's height, in pixels.
    /// </summary>
    [JsonPropertyName("height")]
    public required int Height { get; set; }

    /// <summary>
    /// The file's width, in pixels.
    /// </summary>
    [JsonPropertyName("width")]
    public required int Width { get; set; }

    /// <summary>
    /// The most the platform takes for width plus height, in pixels.
    /// </summary>
    [JsonPropertyName("maximum")]
    public required int Maximum { get; set; }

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
