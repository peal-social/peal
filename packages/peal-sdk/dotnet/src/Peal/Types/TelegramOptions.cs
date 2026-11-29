using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// How a post goes out on a Telegram channel or group, on every part of a thread. Scheduling needs none of them.
/// </summary>
[Serializable]
public record TelegramOptions : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// False sends a text alone without its link's preview; a part with media shows none whatever it says. Left out, the preview is shown.
    /// </summary>
    [JsonPropertyName("linkPreview")]
    public bool? LinkPreview { get; set; }

    /// <summary>
    /// Sends the message with a notification that makes no sound.
    /// </summary>
    [JsonPropertyName("silent")]
    public bool? Silent { get; set; }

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
