using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record PollCapabilitiesDurationMinutes : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The longest a poll stays open, in minutes.
    /// </summary>
    [JsonPropertyName("maximum")]
    public required int Maximum { get; set; }

    /// <summary>
    /// The shortest a poll stays open, in minutes.
    /// </summary>
    [JsonPropertyName("minimum")]
    public required int Minimum { get; set; }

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
