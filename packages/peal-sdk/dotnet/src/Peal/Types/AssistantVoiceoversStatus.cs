using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// Whether the workspace makes voice-overs, with the provider it chose and its own key (the server's operator offers none), and how many it may still ask for today.
/// </summary>
[Serializable]
public record AssistantVoiceoversStatus : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Whether the workspace makes voice-overs: a provider and a model are chosen for `speech`, and its key can be read. Clients hide them otherwise.
    /// </summary>
    [JsonPropertyName("available")]
    public required bool Available { get; set; }

    /// <summary>
    /// How many the workspace may ask for each UTC day.
    /// </summary>
    [JsonPropertyName("dailyLimit")]
    public required int DailyLimit { get; set; }

    /// <summary>
    /// The longest text a voice-over is made from, in UTF-16 code units.
    /// </summary>
    [JsonPropertyName("maxTextLength")]
    public required int MaxTextLength { get; set; }

    /// <summary>
    /// The provider chosen for voice-overs, whose `speech` offer says the voices it suggests, or null when none is.
    /// </summary>
    [JsonPropertyName("provider")]
    public AiProvider? Provider { get; set; }

    /// <summary>
    /// How many the workspace may still ask for today. Midnight UTC starts the count again.
    /// </summary>
    [JsonPropertyName("remaining")]
    public required int Remaining { get; set; }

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
