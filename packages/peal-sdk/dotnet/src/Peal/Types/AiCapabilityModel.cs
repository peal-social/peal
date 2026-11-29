using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// What the workspace uses for one use: the provider it connected and the model asked, or null for both when it chose none, and its requests then go to the server's model, when `serverModel` says there is one, or to nobody.
/// </summary>
[Serializable]
public record AiCapabilityModel : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The use.
    /// </summary>
    [JsonPropertyName("capability")]
    public required AiCapability Capability { get; set; }

    /// <summary>
    /// The model asked for this use, or null when none is chosen.
    /// </summary>
    [JsonPropertyName("model")]
    public string? Model { get; set; }

    /// <summary>
    /// The connected provider chosen for this use, or null when none is.
    /// </summary>
    [JsonPropertyName("provider")]
    public AiProvider? Provider { get; set; }

    /// <summary>
    /// Whether the server's operator set up a model of their own for this use, which works for the workspace while it chooses none.
    /// </summary>
    [JsonPropertyName("serverModel")]
    public required bool ServerModel { get; set; }

    /// <summary>
    /// When the choice was saved, in UTC (ISO 8601), or null while there is none.
    /// </summary>
    [JsonPropertyName("updatedAt")]
    public DateTime? UpdatedAt { get; set; }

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
