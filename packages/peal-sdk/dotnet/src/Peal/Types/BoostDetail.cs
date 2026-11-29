using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A boost with the journal of the requests Peal sent the ad network for it.
/// </summary>
[Serializable]
public record BoostDetail : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The boost.
    /// </summary>
    [JsonPropertyName("boost")]
    public required Boost Boost { get; set; }

    /// <summary>
    /// The requests Peal sent the network for it, oldest first.
    /// </summary>
    [JsonPropertyName("steps")]
    public IEnumerable<BoostStep> Steps { get; set; } = new List<BoostStep>();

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
