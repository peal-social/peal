using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// The fields of a draft's `options` on a channel of this platform, and the rules between them. Both empty where the platform takes no options.
/// </summary>
[Serializable]
public record PlatformCapabilitiesOptions : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The rules between the options.
    /// </summary>
    [JsonPropertyName("constraints")]
    public IEnumerable<OptionConstraint> Constraints { get; set; } = new List<OptionConstraint>();

    /// <summary>
    /// The options a post takes there, field by field.
    /// </summary>
    [JsonPropertyName("fields")]
    public IEnumerable<FieldDescription> Fields { get; set; } = new List<FieldDescription>();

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
