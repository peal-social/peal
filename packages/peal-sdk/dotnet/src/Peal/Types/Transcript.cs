using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using OneOf;
using Peal.Core;

namespace Peal;

/// <summary>
/// What was said in a file of the media library, as the provider wrote it.
/// </summary>
[Serializable]
public record Transcript : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Whether the transcript is now the file's description: it was asked for, and short enough for one.
    /// </summary>
    [JsonPropertyName("descriptionSaved")]
    public required bool DescriptionSaved { get; set; }

    /// <summary>
    /// How long the audio lasts, in seconds, or null when the provider does not say.
    /// </summary>
    [JsonPropertyName("durationSeconds")]
    public OneOf<double, NonFiniteNumber>? DurationSeconds { get; set; }

    /// <summary>
    /// The language spoken, as the provider names it, or null when it does not say.
    /// </summary>
    [JsonPropertyName("language")]
    public string? Language { get; set; }

    /// <summary>
    /// What is said in the file, as the provider wrote it.
    /// </summary>
    [JsonPropertyName("text")]
    public required string Text { get; set; }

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
