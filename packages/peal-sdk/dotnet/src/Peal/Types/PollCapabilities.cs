using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The poll a post may ask on a platform with its first part, whose text is the question. A poll never goes beside a file.
/// </summary>
[Serializable]
public record PollCapabilities : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The limit on each choice's text.
    /// </summary>
    [JsonPropertyName("choiceLimit")]
    public required TextLimit ChoiceLimit { get; set; }

    /// <summary>
    /// How long a poll may stay open, in minutes. Null when the platform decides, whatever the post asks.
    /// </summary>
    [JsonPropertyName("durationMinutes")]
    public PollCapabilitiesDurationMinutes? DurationMinutes { get; set; }

    /// <summary>
    /// The most choices a poll offers.
    /// </summary>
    [JsonPropertyName("maxChoices")]
    public required int MaxChoices { get; set; }

    /// <summary>
    /// The fewest choices a poll offers.
    /// </summary>
    [JsonPropertyName("minChoices")]
    public required int MinChoices { get; set; }

    /// <summary>
    /// Whether a poll may take several picks.
    /// </summary>
    [JsonPropertyName("multipleChoice")]
    public required bool MultipleChoice { get; set; }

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
